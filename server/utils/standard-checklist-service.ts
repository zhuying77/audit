// 标准检查单生成服务（M1（里程碑 1）工单 06）：把已发布标准受控化成有身份、有版本的检查单。
// 口径（规格「标准检查单」一节，待用户裁定 D12/D13/D23 已裁定同意）：
// - 显式生成（页面点「生成/更新标准检查单」），幂等；不挂进标准发布事务（D12）；
// - 身份＝专业＋子部分（分组键「专业码|子部分码」、编号「专业码 子部分码」），不含标准版本；
//   同一子部分有多个已发布版本时，当前标准版本取编号自然序最大者（D13）；
// - 换版判断比两样东西——组成（键、顺序、引用的条款标识）与内容签名（规格「签名口径」九项：
//   发布链差异报告的七个比较值＋中文正文＋成熟度判据清单），任何一样变了就建下一修订号并直接生效、
//   原生效版本转历史、记一条业务事件；两样都没变就不动（幂等）；
// - 内容签名与旧版本的显示内容都落在生成事件的快照里（content_snapshot_json，D23）：覆盖发布会把
//   成熟度判据整组删掉重建，旧版本的判据全文只能从快照来；找不到生效版本的事件时按「有变化」处理
//   （出新版并补上事件），不当作没变；
// - 七个比较值与判据签名复用发布链导出的取值函数与纯函数（publish-service.ts，同一口径不另抄一份）；
// - 内容存在事件快照里、不写进组成项的两个正文列——那两列在字段字典里的含义是「自定义要求正文」。
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { auditItem, businessEvent, checklist, checklistItem, checklistVersion, maturityCriteria } from '../db/schema'
import { DISCIPLINE_CODES } from './disciplines'
import { listChecklistGroups } from './item-library-service'
import { criteriaRowsSignature, libraryComparedValues } from './publish-service'

/** 数据库句柄（普通连接）。事务句柄与之同构（同一基类族，查询方法形状一致），
 *  事务回调里用 asDb 收窄后同样按 Dbx 使用 */
type Dbx = BetterSQLite3Database<typeof import('../db/schema')>
const asDb = (db: unknown): Dbx => db as Dbx

/** 编号的自然顺序（与条款库查询同一比较：ORG（组织）1.2 排在 1.10 之前） */
const byNaturalCode = (a: string, z: string) => a.localeCompare(z, undefined, { numeric: true })

/** 专业显示顺序（分册惯用顺序；字典外编码排最后） */
const disciplineOrder = (code: string) => {
  const at = (DISCIPLINE_CODES as readonly string[]).indexOf(code)
  return at === -1 ? DISCIPLINE_CODES.length : at
}

// ---------- 目标内容（同步流程与状态接口共用的那份算法） ----------

/** 一条标准检查项的内容：签名口径九项的载体——七个比较值（Record 的键与发布链差异报告的字段名一致）、
 *  中文正文、成熟度判据清单；actions 与 markers 另存清单形态供页面显示（比较仍走七个比较值） */
export interface StandardItemContent {
  compared: Record<string, string | null>
  textZh: string | null
  actions: string[]
  markers: string[]
  criteria: { tierLevel: string; seq: string; text: string }[]
}

/** 目标内容的一个检查项（也就是事件快照里存的一项：生成时把 target.items 原样存进去） */
export interface StandardItemSnapshot {
  itemKey: string // S:<条款编号>（数据约定的检查项键）
  code: string // 条款编号（显示编号，如 ORG（组织）1.1.1）
  standardItemId: number // 组成项引用的条款库行标识
  content: StandardItemContent
}

/** 一个（专业, 子部分）的目标内容：当前标准版本下该组全部条款（按编号自然序） */
export interface StandardChecklistTarget {
  disciplineCode: string
  subsectionCode: string
  subsectionTitle: string | null
  versionCode: string
  items: StandardItemSnapshot[]
}

/** 生成事件的快照（content_snapshot_json 的形状）：既是该版本的受控内容（旧版本显示内容的出处，D23），
 *  也是下一次比较的基准；换版事件的 changes 另列变化的条款与变化项 */
export interface StandardSnapshot {
  kind: 'standard'
  standardVersion: string
  discipline: string
  subsection: string
  subsectionTitle: string | null
  items: StandardItemSnapshot[]
  changes?: {
    added: string[]
    removed: string[]
    content: { itemKey: string; code: string; fields: string[] }[]
  }
}

/** 算出全部（专业, 子部分）的目标内容：分组口径与发布摘要、T5 派生视图同一来源（listChecklistGroups），
 *  同一子部分多个已发布版本取编号自然序最大者为当前标准版本；每项内容按签名口径从条款库取当前值 */
export function computeStandardChecklistTargets(db: Dbx): StandardChecklistTarget[] {
  const d = asDb(db)
  // 分组只读派生：listChecklistGroups 内部经 useDb() 连目标库（与这里传入的句柄指向同一个库文件）
  const { groups } = listChecklistGroups({})
  const byGroup = new Map<string, { disciplineCode: string; subsectionCode: string; subsectionTitle: string | null; versionCode: string }>()
  for (const g of groups) {
    const key = `${g.disciplineCode}|${g.subsectionCode}`
    const cur = byGroup.get(key)
    if (!cur || byNaturalCode(g.versionCode, cur.versionCode) > 0)
      byGroup.set(key, { disciplineCode: g.disciplineCode, subsectionCode: g.subsectionCode, subsectionTitle: g.subsectionTitle, versionCode: g.versionCode })
  }

  const targets: StandardChecklistTarget[] = []
  for (const g of byGroup.values()) {
    const rows = d.select().from(auditItem).where(and(
      eq(auditItem.versionCode, g.versionCode),
      eq(auditItem.disciplineCode, g.disciplineCode),
      eq(auditItem.subsectionCode, g.subsectionCode),
    )).all().sort((a, z) => byNaturalCode(a.code, z.code))
    const criteria = rows.length
      ? d.select().from(maturityCriteria).where(and(
          eq(maturityCriteria.versionCode, g.versionCode),
          inArray(maturityCriteria.itemCode, rows.map((r) => r.code)),
        )).orderBy(asc(maturityCriteria.sortOrder)).all()
      : []
    targets.push({
      disciplineCode: g.disciplineCode,
      subsectionCode: g.subsectionCode,
      subsectionTitle: g.subsectionTitle,
      versionCode: g.versionCode,
      items: rows.map((r) => ({
        itemKey: `S:${r.code}`,
        code: r.code,
        standardItemId: r.id,
        content: {
          compared: libraryComparedValues(r), // 七个比较值：与发布链差异报告同一取值函数
          textZh: r.textZh, // 中文正文：签名口径的第八项（演示期发布只写英文，现为空）
          actions: JSON.parse(r.actionsJson) as string[],
          markers: JSON.parse(r.markersJson) as string[],
          criteria: criteria.filter((c) => c.itemCode === r.code)
            .map((c) => ({ tierLevel: c.tierLevel, seq: c.seq, text: c.text })),
        },
      })),
    })
  }
  return targets.sort((a, z) => disciplineOrder(a.disciplineCode) - disciplineOrder(z.disciplineCode)
    || byNaturalCode(a.subsectionCode, z.subsectionCode))
}

// ---------- 换版判断（不写库的纯比较） ----------

/** 生效版本的基准：生效版本行、它的组成项（键按顺序、条款标识取生成时快照里的编号）、内容快照 */
export interface StandardBaseline {
  effective: typeof checklistVersion.$inferSelect
  items: { itemKey: string; code: string | null }[]
  snapshot: StandardSnapshot | null
}

/** 比较结果：changed 汇总组成与内容；added/removed/content 供换版事件的快照列变化清单 */
export interface StandardChangeReport {
  changed: boolean
  added: string[]
  removed: string[]
  content: { itemKey: string; code: string; fields: string[] }[]
}

/** 比较目标内容与生效版本的基准：组成（键、顺序、条款标识）或内容（签名口径九项）任何一样不同就算有变化。
 *  纯函数、不写库；基准没有内容快照（找不到生效版本的生成事件）时按「有变化」处理 */
export function compareStandardTarget(target: StandardChecklistTarget, baseline: StandardBaseline): StandardChangeReport {
  if (!baseline.snapshot) {
    // 没有基准可比：按全量新增呈报（调用方会出新版本并补上事件）
    return { changed: true, added: target.items.map((i) => i.itemKey), removed: [], content: [] }
  }
  const targetKeys = target.items.map((i) => i.itemKey)
  const baseKeys = baseline.items.map((i) => i.itemKey)
  const baseSet = new Set(baseKeys)
  const targetSet = new Set(targetKeys)
  const added = targetKeys.filter((k) => !baseSet.has(k))
  const removed = baseKeys.filter((k) => !targetSet.has(k))
  const compositionChanged = added.length > 0 || removed.length > 0
    || targetKeys.length !== baseKeys.length
    || targetKeys.some((k, i) => k !== baseKeys[i]) // 顺序变化也算组成变化
    || baseline.items.some((b, i) => b.code !== target.items[i]?.code) // 引用的条款标识变了（替换）

  const content: { itemKey: string; code: string; fields: string[] }[] = []
  const snapByKey = new Map(baseline.snapshot.items.map((s) => [s.itemKey, s]))
  for (const t of target.items) {
    const b = snapByKey.get(t.itemKey)
    if (!b) continue // 新增项已在 added 里
    const fields: string[] = []
    const keys = new Set([...Object.keys(t.content.compared), ...Object.keys(b.content.compared)])
    for (const key of keys) {
      if ((t.content.compared[key] ?? null) !== (b.content.compared[key] ?? null)) fields.push(key)
    }
    if ((t.content.textZh ?? null) !== (b.content.textZh ?? null)) fields.push('中文正文')
    if (criteriaRowsSignature(t.content.criteria) !== criteriaRowsSignature(b.content.criteria)) fields.push('成熟度判据')
    if (fields.length) content.push({ itemKey: t.itemKey, code: t.code, fields })
  }
  return { changed: compositionChanged || content.length > 0, added, removed, content }
}

/** 取某个版本的生成事件快照：对象类型 checklist、对象为这张检查单、内容修订号等于版本号、
 *  动作是 generated 或 standard_updated 的最新一条；没有或解析失败返回空 */
export function loadGenerationSnapshot(db: Dbx, checklistId: number, revisionNo: number): StandardSnapshot | null {
  const [row] = asDb(db).select().from(businessEvent).where(and(
    eq(businessEvent.objectType, 'checklist'),
    eq(businessEvent.objectId, checklistId),
    eq(businessEvent.contentRevision, revisionNo),
    inArray(businessEvent.action, ['generated', 'standard_updated']),
  )).orderBy(desc(businessEvent.id)).limit(1).all()
  if (!row?.contentSnapshotJson) return null
  try {
    return JSON.parse(row.contentSnapshotJson) as StandardSnapshot
  } catch {
    return null
  }
}

/** 取一张检查单当前生效版本的基准（生效版本行＋组成项＋内容快照）；没有生效版本返回空 */
function loadEffectiveBaseline(db: Dbx, checklistId: number): StandardBaseline | null {
  const d = asDb(db)
  const [effective] = d.select().from(checklistVersion).where(and(
    eq(checklistVersion.checklistId, checklistId),
    eq(checklistVersion.status, 'effective'),
  )).limit(1).all()
  if (!effective) return null
  const rows = d.select().from(checklistItem).where(eq(checklistItem.checklistVersionId, effective.id))
    .orderBy(asc(checklistItem.sortOrder)).all()
  const snapshot = loadGenerationSnapshot(d, checklistId, effective.revisionNo)
  const snapByKey = new Map((snapshot?.items ?? []).map((s) => [s.itemKey, s]))
  return {
    effective,
    // 组成项的条款标识取生成时快照里的编号（受控内容；快照缺项时为空，比较会判为有变化）
    items: rows.map((r) => ({ itemKey: r.itemKey, code: snapByKey.get(r.itemKey)?.code ?? null })),
    snapshot,
  }
}

// ---------- 生成 / 更新（整个动作在一个事务里） ----------

/** 生成动作的操作人（接口层把当前用户转来；快照里记账号与姓名） */
export interface StandardSyncActor {
  id: number
  account: string
  displayName?: string
}

/** 一次生成的结果计数：新建的检查单数、换版数（含补事件的情形）、未变数 */
export interface StandardSyncResult {
  created: number
  updated: number
  unchanged: number
}

/**
 * 生成 / 更新标准检查单：对每个（专业, 子部分）分组，没有检查单就建（第 1 版直接生效），
 * 有则与生效版本比组成与内容签名，变了就建下一修订号并生效、原生效版本转历史、记一条业务事件；
 * 没变不动（幂等）。整个动作在一个事务里，中途出错全部回滚。
 * opts.interruptTx 只供测试在事务中途注入失败（验证整体回滚），接口层不从客户端接收。
 */
export function syncStandardChecklists(db: Dbx, actor: StandardSyncActor, now: string, opts: { interruptTx?: () => void } = {}): StandardSyncResult {
  const targets = computeStandardChecklistTargets(db)
  return db.transaction((tx) => {
    let created = 0
    let updated = 0
    let unchanged = 0
    for (const target of targets) {
      const groupKey = `${target.disciplineCode}|${target.subsectionCode}`
      const [existing] = tx.select().from(checklist).where(eq(checklist.autoGroupKey, groupKey)).limit(1).all()
      const baseline = existing ? loadEffectiveBaseline(asDb(tx), existing.id) : null
      const comparison = baseline ? compareStandardTarget(target, baseline) : null
      if (baseline && comparison && !comparison.changed) {
        unchanged += 1
        continue
      }
      let checklistId: number
      if (!existing) {
        // 插入的检查单行（R16 规范轴建议 4：原名 created_ 为避撞计数器，改名为说得出它是什么的 inserted）
        const inserted = tx.insert(checklist).values({
          code: `${target.disciplineCode} ${target.subsectionCode}`,
          name: target.subsectionTitle ?? target.subsectionCode,
          kind: 'standard',
          autoGroupKey: groupKey,
          status: 'active',
          createdBy: actor.id,
          createdAt: now,
          updatedAt: now,
        }).returning({ id: checklist.id }).get()!
        checklistId = inserted.id
        created += 1
      } else {
        tx.update(checklist).set({ updatedAt: now }).where(eq(checklist.id, existing.id)).run()
        checklistId = existing.id
        updated += 1
      }
      // 新版本号接在现有最大修订号之后（正常路径＝生效版本号＋1；没有生效版本时按已有最大修订号兜底）
      const revisions = tx.select({ revisionNo: checklistVersion.revisionNo }).from(checklistVersion)
        .where(eq(checklistVersion.checklistId, checklistId)).all()
      const nextRevision = (revisions.length ? Math.max(...revisions.map((r) => r.revisionNo)) : 0) + 1
      if (baseline) tx.update(checklistVersion).set({ status: 'historical' }).where(eq(checklistVersion.id, baseline.effective.id)).run()
      const version = tx.insert(checklistVersion).values({
        checklistId,
        revisionNo: nextRevision,
        status: 'effective',
        // 适用范围记标准版本、专业与子部分（票面验收第 1 条）
        applicableScopeJson: JSON.stringify({
          standardVersion: target.versionCode,
          disciplines: [target.disciplineCode],
          subsection: target.subsectionCode,
        }),
        fieldConfigJson: '{}',
        workflowSnapshotJson: '{}',
        createdBy: actor.id,
        createdAt: now,
        effectiveAt: now,
      }).returning({ id: checklistVersion.id }).get()!
      for (const [index, item] of target.items.entries()) {
        tx.insert(checklistItem).values({
          checklistVersionId: version.id,
          itemKey: item.itemKey,
          sortOrder: index,
          sourceType: 'standard',
          standardItemId: item.standardItemId,
          requirementText: null,
          requirementTextEn: null,
          checkInstruction: null,
        }).run()
      }
      // 事件快照存这份目标内容的全文：既是下一次比较的基准，也是该版本（含将来转历史后）显示内容的出处
      const snapshot: StandardSnapshot = {
        kind: 'standard',
        standardVersion: target.versionCode,
        discipline: target.disciplineCode,
        subsection: target.subsectionCode,
        subsectionTitle: target.subsectionTitle,
        items: target.items,
        ...(comparison ? { changes: { added: comparison.added, removed: comparison.removed, content: comparison.content } } : {}),
      }
      tx.insert(businessEvent).values({
        objectType: 'checklist',
        objectId: checklistId,
        action: baseline ? 'standard_updated' : 'generated',
        contentRevision: nextRevision,
        actorId: actor.id,
        actorSnapshotJson: JSON.stringify({ account: actor.account, displayName: actor.displayName ?? actor.account }),
        occurredAt: now,
        state: 'completed',
        contentSnapshotJson: JSON.stringify(snapshot),
      }).run()
    }
    // 测试注入点：此时本批全部写入已完成，若这里抛错，上面的一切必须整体回滚
    opts.interruptTx?.()
    return { created, updated, unchanged }
  })
}

// ---------- 状态（与生成共用同一份目标内容算法与纯比较） ----------

/** 「已发布标准 N 组 / 已生成 M 张 / 待生成或需更新 K 张」：M 与 K 对 N 构成划分——
 *  已生成＝有检查单、有生效版本且内容没变；待生成或需更新＝其余（没有检查单、没有生效版本或比较判有变化） */
export interface StandardSyncStatus {
  publishedGroups: number
  generated: number
  pending: number
}

/** 标准检查单的生成状态：用生成服务里同一个比较判断「需更新」，不另写一套 */
export function standardChecklistStatus(db: Dbx): StandardSyncStatus {
  const targets = computeStandardChecklistTargets(db)
  let generated = 0
  let pending = 0
  for (const target of targets) {
    const [existing] = db.select().from(checklist)
      .where(eq(checklist.autoGroupKey, `${target.disciplineCode}|${target.subsectionCode}`)).limit(1).all()
    const baseline = existing ? loadEffectiveBaseline(db, existing.id) : null
    if (!baseline || compareStandardTarget(target, baseline).changed) pending += 1
    else generated += 1
  }
  return { publishedGroups: targets.length, generated, pending }
}
