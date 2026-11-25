// 发布入库服务（T4）：批次 → 条款库的事务写入 + 差异报告 + 组单摘要。
// 原则：
// - 入库取「当前值」（人工修正优先，解析原值只留痕不动）；
// - (条款号, 版本) 唯一键拦截重复发布：先出差异报告，人工明确选择「覆盖」才更新现行条款，绝不静默覆盖（ITEM-07/08）；
// - 事务写入条款+判据+子部分+版本+批次状态，全成或全回滚（不留半成品）；
// - 按子部分汇总分组（D1 口径）：发布摘要只呈现分组结果；受控的标准检查单到「标准检查单」页显式生成
//   （M1（里程碑 1）工单 06、规格待用户裁定 D12/D14），发布事务不写检查单。
import { and, asc, eq } from 'drizzle-orm'
import { useDb } from '../db'
import {
  auditItem, importBatch, importItemResult, maturityCriteria,
  standardDiscipline, standardSubsection, standardVersion,
} from '../db/schema'
import { currentProvision } from './import-service'
import { DISCIPLINE_NAMES, type DisciplineCode } from './disciplines'
import type { Provision } from './ism-parser'

/** 发布前置不满足或状态不允许，附带给用户看的原因 */
export class PublishRejected extends Error {}
/** 批次不存在 */
export class PublishNotFound extends Error {}

/** 演示只发布 Ed18R1（上传页固定目标版本）；版本行在发布时建立 */
const VERSION_NAME = 'ISM（IOSA 标准手册）Ed 18 Rev 1'

/** 批次一行的当前值与派生标识 */
interface BatchItem {
  id: number
  code: string // 显示编号，如 ORG（组织）1.1.1
  subsectionCode: string
  provision: Provision
  reviewStatus: string
}

function loadBatchItems(batchId: number): BatchItem[] {
  const db = useDb()
  const rows = db.select().from(importItemResult).where(eq(importItemResult.batchId, batchId))
    .orderBy(asc(importItemResult.id)).all()
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    subsectionCode: r.subsectionCode,
    provision: currentProvision(r).provision,
    reviewStatus: r.reviewStatus,
  }))
}

// ---------- 差异报告（ITEM-07/08） ----------

export interface DiffFieldChange { label: string; old: string | null; new: string | null }
export interface DiffRevisedEntry { code: string; changed: DiffFieldChange[]; criteriaChanged: boolean }
export interface DiffReport {
  versionCode: string
  disciplineCode: string
  /** 批次有、现行没有 */
  added: string[]
  /** 现行有、批次没有——如实呈现；覆盖发布不删除现行条款（完整对照与补审线索属 ITEM-08 正式版） */
  removed: string[]
  /** 两边都有但内容不同 */
  revised: DiffRevisedEntry[]
  unchanged: number
  /** 需要授权覆盖的条款数（与现行重叠） */
  conflicts: number
}

/** 逐字段比较的口径：字段名给界面显示用，取值函数把九字段压成可比较的文本 */
const COMPARED: { label: string; of: (p: Provision) => string | null }[] = [
  { label: '标准要求', of: (p) => p.text },
  { label: '性质', of: (p) => p.nature },
  { label: '指导材料', of: (p) => p.guidance },
  { label: '审计行动', of: (p) => p.actions.join('\n') || null },
  { label: '条款标记', of: (p) => p.markers.join(' ') || null },
  { label: '期望结果', of: (p) => p.maturity?.desired ?? null },
  { label: '适用性考虑', of: (p) => p.maturity?.suitability ?? null },
]

type LibraryRow = typeof auditItem.$inferSelect
type CriteriaRow = typeof maturityCriteria.$inferSelect

/** 条款库行的七个比较值（逐字段比较口径在条款库这一侧的取值；标签键与 COMPARED 的 label 一一对应）。
 *  导出供标准检查单的内容签名复用（M1（里程碑 1）工单 06）：发布链的差异报告与检查单换版判断用同一口径，
 *  不另抄一份——发布链自己的比较清单吃的是批次侧数据，直接拿来比不了条款库行 */
export function libraryComparedValues(lib: LibraryRow): Record<string, string | null> {
  return {
    标准要求: lib.textEn, 性质: lib.nature, 指导材料: lib.guidance,
    审计行动: (JSON.parse(lib.actionsJson) as string[]).join('\n') || null,
    条款标记: (JSON.parse(lib.markersJson) as string[]).join(' ') || null,
    期望结果: lib.maturityDesired, 适用性考虑: lib.maturitySuitability,
  }
}

/** 判据清单拼签名（纯函数，输入判据清单输出签名）：档名+序号+文本排序后拼接，比较用（行的增删改都算变化）。
 *  导出供标准检查单的内容签名复用（M1（里程碑 1）工单 06）——两侧清单各算一次签名再比 */
export function criteriaRowsSignature(entries: readonly { tierLevel: string; seq: string; text: string }[]): string {
  return entries.map((r) => `${r.tierLevel}|${r.seq}|${r.text}`).sort().join('\u0000')
}

/** 判据签名：先按条款编号筛出该条款的判据行，再拼签名 */
function criteriaSignature(rows: CriteriaRow[], itemCode: string): string {
  return criteriaRowsSignature(rows.filter((r) => r.itemCode === itemCode))
}

function diffProvisions(batchItems: BatchItem[], library: LibraryRow[], criteria: CriteriaRow[], versionCode: string, disciplineCode: string): DiffReport {
  const libByCode = new Map(library.map((r) => [r.code, r]))
  const batchCodes = new Set(batchItems.map((i) => i.code))
  const added: string[] = []
  const revised: DiffRevisedEntry[] = []
  let unchanged = 0
  for (const item of batchItems) {
    const lib = libByCode.get(item.code)
    if (!lib) { added.push(item.code); continue }
    const changed: DiffFieldChange[] = []
    const libValues = libraryComparedValues(lib)
    for (const { label, of } of COMPARED) {
      const now = of(item.provision)
      const was = libValues[label] ?? null
      if ((now ?? null) !== (was ?? null)) changed.push({ label, old: was, new: now })
    }
    const criteriaChanged = item.provision.maturity
      ? criteriaSignature(criteria, item.code) !==
        item.provision.maturity.tiers.flatMap((t) => t.items.map((i) => `${t.level}|${i.seq}|${i.text}`)).sort().join('\u0000')
      : criteria.some((r) => r.itemCode === item.code)
    if (changed.length || criteriaChanged) revised.push({ code: item.code, changed, criteriaChanged })
    else unchanged += 1
  }
  const removed = library.map((r) => r.code).filter((c) => !batchCodes.has(c))
    .sort((a, z) => a.localeCompare(z, undefined, { numeric: true }))
  return {
    versionCode, disciplineCode,
    added: added.sort((a, z) => a.localeCompare(z, undefined, { numeric: true })),
    removed, revised, unchanged,
    conflicts: library.filter((r) => batchCodes.has(r.code)).length,
  }
}

/** 批次当前值与该版本该专业现行条款的差异报告。批次必须存在；不要求已发布（重复导入的文件也能看差异） */
export function diffBatchAgainstLibrary(batchId: number): DiffReport {
  const db = useDb()
  const [batch] = db.select().from(importBatch).where(eq(importBatch.id, batchId)).limit(1).all()
  if (!batch) throw new PublishNotFound(`批次 ${batchId} 不存在`)
  const items = loadBatchItems(batchId)
  const [first] = items
  if (!first) throw new PublishRejected('批次里没有条款，无法比对')
  const disciplineCode = first.provision.discipline
  const library = db.select().from(auditItem)
    .where(and(eq(auditItem.versionCode, batch.versionCode), eq(auditItem.disciplineCode, disciplineCode))).all()
  const criteria = library.length
    ? db.select().from(maturityCriteria).where(eq(maturityCriteria.versionCode, batch.versionCode)).all()
    : []
  return diffProvisions(items, library, criteria, batch.versionCode, disciplineCode)
}

// ---------- 发布预览（发布页数据） ----------

export interface PublishPreview {
  batch: { id: number; fileName: string; versionCode: string; status: string; importTime: string; importer: string; publishTime: string | null; residualAck: boolean | null }
  totalItems: number
  reviewedCount: number
  pendingCount: number
  /** 未识别残余总行数（含已处置）——「已知悉」勾选的 N */
  residualRows: number
  /** 尚未处置的残余行数（>0 不能发布） */
  openResidualRows: number
  residualAbsorbed: number
  residualIgnored: number
  ready: boolean
  blockers: string[]
  /** 该版本该专业现行条款数（0 = 首次发布） */
  libraryCount: number
  /** 批次与现行重叠的条款数（发布时先出差异报告，需人工授权覆盖） */
  collisionCount: number
}

export function getPublishPreview(batchId: number): PublishPreview | null {
  const db = useDb()
  const [batch] = db.select().from(importBatch).where(eq(importBatch.id, batchId)).limit(1).all()
  if (!batch) return null
  const items = loadBatchItems(batchId)
  const pendingCount = items.filter((i) => i.reviewStatus === 'pending').length
  let openResidualRows = 0
  let residualRows = 0
  let residualAbsorbed = 0
  let residualIgnored = 0
  for (const r of db.select().from(importItemResult).where(eq(importItemResult.batchId, batchId)).all()) {
    const parsed = JSON.parse(r.parsedJson) as Provision
    const dispositions = JSON.parse(r.residualDispositionsJson) as { index: number; action: string }[]
    residualRows += parsed.residuals.length
    for (let i = 0; i < parsed.residuals.length; i += 1) {
      const d = dispositions.find((x) => x.index === i)
      if (!d) openResidualRows += 1
      else if (d.action === 'absorbed') residualAbsorbed += 1
      else residualIgnored += 1
    }
  }
  const disciplineCode = items[0]?.provision.discipline ?? ''
  const libraryCount = disciplineCode
    ? db.select().from(auditItem)
      .where(and(eq(auditItem.versionCode, batch.versionCode), eq(auditItem.disciplineCode, disciplineCode))).all().length
    : 0
  const collisionCount = items.filter((i) => db.select().from(auditItem)
    .where(and(eq(auditItem.code, i.code), eq(auditItem.versionCode, batch.versionCode))).all().length > 0).length
  const blockers: string[] = []
  if (batch.status === 'published') blockers.push('该批次已发布过')
  if (pendingCount > 0) blockers.push(`还有 ${pendingCount} 条条款待校核`)
  if (openResidualRows > 0) blockers.push(`还有 ${openResidualRows} 行未识别残余未处置`)
  return {
    batch: { id: batch.id, fileName: batch.fileName, versionCode: batch.versionCode, status: batch.status, importTime: batch.importTime, importer: batch.importer, publishTime: batch.publishTime, residualAck: batch.publishResidualAck },
    totalItems: items.length, reviewedCount: items.length - pendingCount,
    pendingCount, residualRows, openResidualRows, residualAbsorbed, residualIgnored,
    ready: blockers.length === 0, blockers, libraryCount, collisionCount,
  }
}

// ---------- 发布执行 ----------

export interface PublishSummary {
  batchId: number
  versionCode: string
  disciplineCode: string
  itemsPublished: number
  overwritten: number
  criteriaItems: number
  criteriaRows: number
  subsections: number
  /** 按子部分汇总分组（D1 口径）：发布结果呈现用；受控的标准检查单到「标准检查单」页生成（M1（里程碑 1）工单 06，D12/D14） */
  checklistGroups: { code: string; title: string; count: number }[]
}

export interface PublishOutcome {
  status: 'published' | 'collision'
  summary?: PublishSummary
  diff?: DiffReport
}

/**
 * 发布一个批次：前置校验 → 碰撞拦截 → 事务写入（版本/专业/子部分/条款/判据/批次状态）。
 * opts.overwrite 仅在出现碰撞时有效：true = 按差异报告更新重叠条款（人工已看过差异）；
 * 不传或 false 时重叠 → 返回差异报告，什么都不写。
 * opts.interruptTx 只供测试在事务中途注入失败（验证整体回滚），接口层不从客户端接收。
 */
export function publishBatch(batchId: number, opts: { residualAcknowledged?: boolean; overwrite?: boolean; interruptTx?: () => void } = {}): PublishOutcome {
  const db = useDb()
  const [batch] = db.select().from(importBatch).where(eq(importBatch.id, batchId)).limit(1).all()
  if (!batch) throw new PublishNotFound(`批次 ${batchId} 不存在`)
  const items = loadBatchItems(batchId)
  const [firstItem] = items
  if (!firstItem) throw new PublishRejected('批次里没有条款，无法发布')
  if (batch.status === 'published') throw new PublishRejected(`批次 ${batchId} 已发布过（${batch.publishTime ?? '时间未知'}）；重复导入请用差异报告核对，不再重复发布`)
  // 批内重复编号是结构异常：两个同名条款无法同时入库（(条款号, 版本) 唯一键），必须在预检就拦下，
  // 不能靠事务内「存在即更新」兜底——那会把第二个同名条款静默覆盖掉第一个
  const duplicated = items.find((i, idx) => items.some((o, oidx) => oidx !== idx && o.code === i.code))
  if (duplicated) throw new PublishRejected(`批次内存在重复条款编号（${duplicated.code}），请回到人工校核处理后再发布`)

  const pending = items.filter((i) => i.reviewStatus === 'pending')
  const firstPending = pending.at(0)
  if (firstPending) throw new PublishRejected(`还有 ${pending.length} 条条款待校核（${firstPending.code} 等），全部校核完成后才能发布`)
  const preview = getPublishPreview(batchId)
  if (preview && preview.openResidualRows > 0)
    throw new PublishRejected(`还有 ${preview.openResidualRows} 行未识别残余未处置（补录或忽略后才能发布）`)
  if (preview && preview.residualRows > 0 && !opts.residualAcknowledged)
    throw new PublishRejected(`本批次有 ${preview.residualRows} 行未识别残余（已人工处置）。请勾选「已知悉未识别残余（${preview.residualRows} 条）」后再发布`)

  const disciplineCode = firstItem.provision.discipline
  const library = db.select().from(auditItem)
    .where(and(eq(auditItem.versionCode, batch.versionCode), eq(auditItem.disciplineCode, disciplineCode))).all()
  const criteria = library.length
    ? db.select().from(maturityCriteria).where(eq(maturityCriteria.versionCode, batch.versionCode)).all()
    : []
  const diff = diffProvisions(items, library, criteria, batch.versionCode, disciplineCode)
  if (diff.conflicts > 0 && !opts.overwrite) return { status: 'collision', diff }

  // —— 事务写入：以下任一步失败整体回滚 ——
  const summary = db.transaction((tx) => {
    const [ver] = tx.select().from(standardVersion).where(eq(standardVersion.code, batch.versionCode)).limit(1).all()
    if (!ver) tx.insert(standardVersion).values({ code: batch.versionCode, name: VERSION_NAME, status: 'published' }).run()
    else if (ver.status !== 'published')
      tx.update(standardVersion).set({ status: 'published' }).where(eq(standardVersion.id, ver.id)).run()

    const [disc] = tx.select().from(standardDiscipline).where(eq(standardDiscipline.code, disciplineCode)).limit(1).all()
    if (!disc) tx.insert(standardDiscipline).values({
      // 运行时的专业码来自解析输出（可能超出预定义八码），断言 + fallback 保持原行为
      code: disciplineCode, name: DISCIPLINE_NAMES[disciplineCode as DisciplineCode] ?? disciplineCode,
      notApplicable: disciplineCode === 'CAB',
    }).run()

    // 子部分：同一 (专业, 版本, 码) 只建一行
    const seenSub = new Set<string>()
    let subsections = 0
    for (const item of items) {
      const key = item.subsectionCode
      if (seenSub.has(key)) continue
      seenSub.add(key)
      const [sub] = tx.select().from(standardSubsection)
        .where(and(
          eq(standardSubsection.disciplineCode, disciplineCode),
          eq(standardSubsection.versionCode, batch.versionCode),
          eq(standardSubsection.code, key),
        )).limit(1).all()
      if (!sub) {
        tx.insert(standardSubsection).values({
          disciplineCode, versionCode: batch.versionCode, code: key,
          title: item.provision.subsection?.slice(key.length).trim() || key,
        }).run()
        subsections += 1
      }
    }

    // 条款与判据：重叠条款按差异报告授权更新（判据整组重建），其余插入
    let overwritten = 0
    let criteriaRows = 0
    const criteriaItems = new Set<string>()
    for (const item of items) {
      const p = item.provision
      const values = {
        code: item.code, versionCode: batch.versionCode, disciplineCode,
        subsectionCode: item.subsectionCode,
        textEn: p.text ?? '', textZh: null, translationStatus: 'pending',
        nature: p.nature ?? '', markersJson: JSON.stringify(p.markers),
        actionsJson: JSON.stringify(p.actions), guidance: p.guidance,
        maturityDesired: p.maturity?.desired ?? null,
        maturitySuitability: p.maturity?.suitability ?? null,
        // 追溯到本次发布的校核结果（附件引用、批次原件由此取；schema 的 M0（里程碑 0）补强列，T5 起回填）
        sourceResultId: item.id,
      }
      const [existing] = tx.select().from(auditItem)
        .where(and(eq(auditItem.code, item.code), eq(auditItem.versionCode, batch.versionCode))).limit(1).all()
      if (existing && !opts.overwrite) {
        // 预检之后、事务之内被并发发布的同名条款抢了先（预检用的库快照已过期）：中止并整体回滚，绝不无授权覆盖
        throw new Error(`条款 ${item.code} 在发布事务开始前已被其他发布更新，本次发布已中止（未写入任何数据），请重新核对差异`)
      }
      if (existing) {
        tx.update(auditItem).set(values).where(eq(auditItem.id, existing.id)).run()
        overwritten += 1
        tx.delete(maturityCriteria).where(and(eq(maturityCriteria.itemCode, item.code), eq(maturityCriteria.versionCode, batch.versionCode))).run()
      } else {
        tx.insert(auditItem).values(values).run()
      }
      if (p.maturity) {
        criteriaItems.add(item.code)
        let order = 0
        for (const tier of p.maturity.tiers) {
          for (const c of tier.items) {
            tx.insert(maturityCriteria).values({
              itemCode: item.code, versionCode: batch.versionCode,
              tierLevel: tier.level, seq: c.seq, text: c.text, sortOrder: order,
            }).run()
            order += 1
            criteriaRows += 1
          }
        }
      }
    }

    // 测试注入点：此时版本/专业/子部分/条款/判据都已写入，若这里抛错，上面的一切必须整体回滚
    opts.interruptTx?.()

    tx.update(importBatch).set({
      status: 'published',
      publishTime: new Date().toISOString(),
      publishResidualAck: preview && preview.residualRows > 0 ? !!opts.residualAcknowledged : null,
    }).where(eq(importBatch.id, batchId)).run()

    // 按子部分汇总分组（派生自本次入库的条款）：只在摘要里呈现，不写检查单表——
    // 受控的标准检查单由生成服务落库（M1（里程碑 1）工单 06）
    const bySub = new Map<string, { title: string; count: number }>()
    for (const item of items) {
      const cur = bySub.get(item.subsectionCode)
        ?? { title: item.provision.subsection?.slice(item.subsectionCode.length).trim() || item.subsectionCode, count: 0 }
      cur.count += 1
      bySub.set(item.subsectionCode, cur)
    }
    return {
      batchId, versionCode: batch.versionCode, disciplineCode,
      itemsPublished: items.length, overwritten,
      criteriaItems: criteriaItems.size, criteriaRows, subsections,
      checklistGroups: [...bySub.entries()]
        .map(([code, v]) => ({ code, title: v.title, count: v.count }))
        .sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true })),
    } satisfies PublishSummary
  })
  return { status: 'published', summary }
}
