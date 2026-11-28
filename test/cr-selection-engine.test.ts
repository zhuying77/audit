// CR（符合性报告）取数与覆盖引擎的服务层测试（M4（里程碑 4，报告）工单 02）。覆盖票面验收的服务层各条：
// - 目标条款集：注册期目标版本×适用专业（scope_json（范围）收窄时按其过滤）——收窄前后集合比对；
// - 五门槛过滤与排除原因（CR-03）：各门槛命中/不命中的组合逐一有用例——内部与临时项不计（CR-05）、
//   版本不匹配（未确认映射）、时间超范围（晚于统计截止日与早于注册期起两种）、未通过复核（实例非
//   approved〔通过〕——含整单未提交的填充中实例）、缺必要资料（结论空、日期空、不符合无问题行——
//   问题行删除后引擎复查发现；不适用无理由被库约束拦住、直改被拒）；排除原因文案逐条断言；
// - 稳定选择（CR-02、确认记录第 3 节第 5 项）：同日三候选按「复核时间倒序→评估标识倒序」定序，
//   被排除候选照常进候选清单（按日期排序）但不被采用；
// - 映射沿用（确认记录第 26 项）：已确认映射（allow_reuse〔允许沿用〕且 unchanged〔要求未变〕）计入
//   目标条款、mapping_id（映射标识）记依据、原评估来源不被改写；未确认映射不计且轨迹注明；
// - 计数口径（CR-04、确认记录第 16 项）：条款总数、有效不适用（双排除）、已审适用（有效不符合也属
//   已审）、未覆盖、不符合数——覆盖计数由构造的已知条款集与评估矩阵手工重算比对；聚合数＝明细计数
//   手工重算（聚合与逐条款明细同源）；
// - 取数轨迹：selectPerTarget（逐条款选择）返回值即 selection_trace_json（取数轨迹）的原料
//   （写入报告行在工单 03），候选清单（评估标识、实例、任务、实际日期、复核时间、是否被采用）逐项断言；
// - 关联未关闭问题（CR-06）：最新评估为符合的条款仍含未关闭问题；已关闭问题不入快照；被删除的问题行
//   不再出现；issue_state_captured_at（问题状态取数时间）与评估截止日分别给出（CR-14）；
// - 全不适用集与空集的「—（无适用条款）」：目标版本换成只有不适用结论的版本（standardVersionId〔目标
//   版本标识〕覆盖参数）与专业收窄到无条款专业（FLT〔飞行〕）两种形态；
// - 推导不回写（domain-003 同款）：引擎跑前后业务表零变化（逐表行数＋关键表整行内容比对）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m4-engine.db 与存档目录 data/test-m4-engine-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对前后状态（真实数据守卫）。
// 数据准备复用 M2（里程碑 2，计划与执行）端到端与服务层测试的建链步骤写法（服务层直调、不起服务）：
// 发布真实 ORG（组织）分册→生成标准检查单→年度批次预挂→审批发布→任务/成员/负责人→下发→评估→
// 提交→复核通过；另建两个草稿版本（Ed19D 映射源、Ed20N 全不适用目标）经自制检查单走同一执行链。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, auditItem, auditTask, checklist,
  checklistExecution, checklistVersion, issue, organization,
  planChecklist, standardItemMapping, standardSubsection, standardVersion,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import {
  createChecklist, reviewVersion, saveDraftVersion, submitVersion,
} from '../server/utils/custom-checklist-service'
import {
  createBatch, publishPlanBatch, reviewBatch, reviewSpecialEntry, setPlanChecklists,
  submitBatch, submitSpecialEntry, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers } from '../server/utils/task-dispatch-service'
import { appendTemporaryItem, saveAssessment, type SaveAssessmentInput } from '../server/utils/execution-service'
import { review, submit } from '../server/utils/submission-service'
import { createRegistrationPeriod } from '../server/utils/registration-period-service'
import {
  aggregateCoverage, collectCandidates, selectPerTarget,
  CR_EXCLUSION_REASONS, NO_APPLICABLE_ITEMS_LABEL, CrEngineNotFound, CrEngineRejected,
} from '../server/utils/cr-selection-engine'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m4-engine.db'
const UPLOADS = 'data/test-m4-engine-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m4-engine）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m4-engine')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)
const realDbWalBefore = fileStamp(`${REAL_DB}-wal`)
const realDbShmBefore = fileStamp(`${REAL_DB}-shm`)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(join(repoRoot, f))) rmSync(join(repoRoot, f))
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(join(repoRoot, TEST_DB))
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-28T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库一族三个文件不应被创建、删除或改写（真实数据守卫）
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
  expect(fileStamp(`${REAL_DB}-wal`)).toBe(realDbWalBefore)
  expect(fileStamp(`${REAL_DB}-shm`)).toBe(realDbShmBefore)
})

// ---------- 公共小助手（写法照 M2〔里程碑 2，计划与执行〕服务层测试） ----------

const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
const actorOf = (account: string): { id: number; account: string; displayName: string } => {
  const id = userIdByAccount(account)
  const [row] = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, account, displayName: row?.displayName ?? account }
}
const SHI = actorOf('shiguoxiang') // 任务组长（持 ORG（组织）授权）
const ZHANG = actorOf('zhangzhiming') // 审计员（持 ORG（组织）授权）
const NOW = '2027-03-01T08:00:00.000Z' // 建链动作的通用时刻
const SITE = 'NJFGS' // 南京分公司编码（责任部门用）

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
const unitNJ = orgIdByCode(SITE)
const libItem = (code: string, versionCode: string) => {
  const [row] = db.select().from(auditItem)
    .where(and(eq(auditItem.code, code), eq(auditItem.versionCode, versionCode))).limit(1).all()
  if (!row) throw new Error(`条款 ${versionCode}/${code} 不存在`)
  return row
}
const stdChecklist = (code: string) => {
  const [cl] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!cl) throw new Error(`检查单 ${code} 不存在`)
  const [ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl.id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  if (!ver) throw new Error(`检查单 ${code} 没有生效版本`)
  return cl.id
}
const executionOfRow = (planChecklistId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()
  if (!row) throw new Error(`计划行 ${planChecklistId} 没有实例`)
  return row
}
const reloadExecution = (executionId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 不存在`)
  return row
}
const itemRow = (executionId: number, itemKey: string) => {
  const [row] = db.select().from(assessment)
    .where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 没有检查项 ${itemKey}`)
  return row
}
const activeStandardKeys = (executionId: number) =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
    .filter((r) => r.isActive && r.sourceType === 'standard')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((r) => r.itemKey)
const issueOf = (assessmentId: number) => {
  const [row] = db.select().from(issue).where(eq(issue.assessmentId, assessmentId)).limit(1).all()
  if (!row) throw new Error(`评估 ${assessmentId} 没有问题行`)
  return row
}

/** 一张实例的标准项按计划填写（perKey 逐项覆盖结论/日期/是否带完整草稿问题；skip 整项不动） */
function fillExecution(executionId: number, actor: { id: number; account: string; displayName: string }, plan: {
  defaultDate: string
  perKey?: Record<string, { conclusion?: string; date?: string; omitDate?: boolean; draft?: boolean }>
  skip?: string[]
}) {
  for (const key of activeStandardKeys(executionId)) {
    if (plan.skip?.includes(key)) continue
    const p = plan.perKey?.[key]
    const conclusion = p?.conclusion ?? 'documented_implemented'
    const payload: SaveAssessmentInput = {
      updatedRevision: itemRow(executionId, key).updatedRevision,
      checklistVersionId: reloadExecution(executionId).checklistVersionId,
      conclusion,
      ...(p?.omitDate ? {} : { assessedOn: p?.date ?? plan.defaultDate }),
    }
    if (conclusion === 'not_applicable') payload.notApplicableReason = '演示不适用：公司无对应业务场景。'
    if (p?.draft) payload.draftIssue = {
      fact: `演示不符合事实（${key}）。`, severity: 2, likelihood: 3,
      departmentId: unitNJ, responsiblePersonId: actor.id,
    }
    saveAssessment(db, actor, executionId, key, payload, NOW)
  }
}

// ---------- 数据准备：发布真实分册、五个年度任务＋一个专项任务、评估矩阵、映射与注册期 ----------

const ids = {
  t1: 0, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, // 六个任务
  ex1_11: 0, ex1_15: 0, ex2_11: 0, ex2_15: 0, ex3_11: 0, ex3_15: 0, // 年度任务的两张实例（ORG〔组织〕1.1 与 1.5）
  ex4_11: 0, ex4_15: 0, ex5_11: 0, ex5_15: 0,
  ex6_src: 0, ex6_int: 0, ex6_na: 0, // 专项任务的三张实例（映射源自制单、内部项自制单、全不适用自制单）
  periodId: 0, ed18Id: 0, ed19Id: 0, ed20Id: 0,
  mapConfirmed: 0, mapUnconfirmed: 0,
  issueT1_151: 0, issueT2_156: 0, issueT1_153: 0, issueT2_154: 0,
}
// 各场景条款（Ed18R1〔已发布版本〕内的编号；3.1.1/3.1.2 作映射目标 X 与 Y）
const CODE_X = 'ORG 3.1.1'
const CODE_Y = 'ORG 3.1.2'

beforeAll(async () => {
  // 1) 发布真实 ORG（组织）分册 → 77 条款 → 22 张标准检查单
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)
  const [ed18] = db.select().from(standardVersion).where(eq(standardVersion.code, 'Ed18R1')).limit(1).all()
  ids.ed18Id = ed18!.id
  expect(db.select().from(auditItem).where(eq(auditItem.versionCode, 'Ed18R1')).all()).toHaveLength(77)

  // 2) 年度批次：五个条目（各预挂 ORG〔组织〕1.1 与 1.5）→ 审批 → 发布 → 任务 → 成员 → 负责人 → 下发
  const org11 = stdChecklist('ORG 1.1')
  const org15 = stdChecklist('ORG 1.5')
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（引擎）' }, NOW).batchId
  const entryIds: number[] = []
  for (const seq of [1, 2, 3, 4, 5]) {
    const entry = upsertEntry(db, ACTOR, {
      sourceType: 'annual', batchId, name: `2027 南京系统审计（引擎矩阵 ${seq}）`, auditedUnitId: unitNJ,
      auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
      proposedLeaderId: SHI.id,
    }, NOW)
    entryIds.push(entry.entryId)
    setPlanChecklists(db, ACTOR, entry.entryId, [{ checklistId: org11 }, { checklistId: org15 }], NOW)
  }
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rowsOf = (entryId: number) =>
    db.select().from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(planChecklist.id).all()
  const buildTask = (entryId: number, owner: { id: number }) => {
    const taskId = ensureTask(db, ACTOR, entryId, NOW).taskId
    setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
    const [row11, row15] = rowsOf(entryId)
    assignOwner(db, ACTOR, taskId, row11!.id, owner.id, NOW)
    assignOwner(db, ACTOR, taskId, row15!.id, owner.id, NOW)
    dispatch(db, ACTOR, taskId, [row11!.id, row15!.id], NOW)
    return { taskId, ex11: executionOfRow(row11!.id).id, ex15: executionOfRow(row15!.id).id }
  }
  const t1 = buildTask(entryIds[0]!, SHI)
  const t2 = buildTask(entryIds[1]!, ZHANG)
  const t3 = buildTask(entryIds[2]!, SHI)
  const t4 = buildTask(entryIds[3]!, ZHANG)
  const t5 = buildTask(entryIds[4]!, SHI)
  Object.assign(ids, {
    t1: t1.taskId, t2: t2.taskId, t3: t3.taskId, t4: t4.taskId, t5: t5.taskId,
    ex1_11: t1.ex11, ex1_15: t1.ex15, ex2_11: t2.ex11, ex2_15: t2.ex15,
    ex3_11: t3.ex11, ex3_15: t3.ex15, ex4_11: t4.ex11, ex4_15: t4.ex15, ex5_11: t5.ex11, ex5_15: t5.ex15,
  })
  // 已知数字钉住：ORG（组织）1.1 四项、1.5 七项（覆盖计数的独立真值之一）
  expect(activeStandardKeys(ids.ex1_11)).toHaveLength(4)
  expect(activeStandardKeys(ids.ex1_15)).toHaveLength(7)

  // 3) 两个草稿版本＋自制检查单：Ed19D（映射源，两项）、Ed20N（全不适用目标，两项）、内部项单（一项）
  const makeVersion = (code: string, name: string, subsection: string, itemCodes: string[]) => {
    const [version] = db.insert(standardVersion).values({ code, name, status: 'draft' }).returning({ id: standardVersion.id }).all()
    db.insert(standardSubsection).values({
      disciplineCode: 'ORG', versionCode: code, code: subsection, title: `${name}（测试子部分）`,
    }).run()
    const itemIds: number[] = []
    for (const [index, itemCode] of itemCodes.entries()) {
      const [item] = db.insert(auditItem).values({
        code: itemCode, versionCode: code, disciplineCode: 'ORG', subsectionCode: subsection,
        textEn: `Demonstration provision ${itemCode} of ${code}.`, nature: index % 2 === 0 ? 'S' : 'RP',
      }).returning({ id: auditItem.id }).all()
      itemIds.push(item!.id)
    }
    return { versionId: version!.id, itemIds }
  }
  const ed19 = makeVersion('Ed19D', '第 19 版草稿（映射源）', '9.9', ['ORG 9.9.1', 'ORG 9.9.2'])
  const ed20 = makeVersion('Ed20N', '第 20 版草稿（全不适用目标）', '8.8', ['ORG 8.8.1', 'ORG 8.8.2'])
  ids.ed19Id = ed19.versionId
  ids.ed20Id = ed20.versionId
  const makeCustomChecklist = (name: string, items: { sourceType: string; standardItemId?: number; requirementText?: string }[]) => {
    const created = createChecklist(db, ACTOR, { name }, NOW)
    saveDraftVersion(db, ACTOR, created.checklistId, 1, { name, items }, NOW)
    submitVersion(db, ACTOR, created.checklistId, 1, NOW)
    reviewVersion(db, ACTOR, created.checklistId, 1, { decision: 'approve' }, NOW)
    return created.checklistId
  }
  const clSrc = makeCustomChecklist('引擎矩阵·映射源单（Ed19D）', [
    { sourceType: 'standard', standardItemId: ed19.itemIds[0] },
    { sourceType: 'standard', standardItemId: ed19.itemIds[1] },
  ])
  const clInt = makeCustomChecklist('引擎矩阵·内部项单', [
    { sourceType: 'internal', requirementText: '引擎矩阵用内部检查项：核对演示链路。' },
  ])
  const clNa = makeCustomChecklist('引擎矩阵·全不适用单（Ed20N）', [
    { sourceType: 'standard', standardItemId: ed20.itemIds[0] },
    { sourceType: 'standard', standardItemId: ed20.itemIds[1] },
  ])

  // 4) 专项条目挂三张自制单 → 独立审批 → 任务 → 下发
  const special = upsertEntry(db, ACTOR, {
    sourceType: 'special', name: '2027 引擎矩阵专项审计', auditedUnitId: unitNJ,
    auditType: 'SP', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-04', plannedMonthUntil: '2027-04',
    proposedLeaderId: SHI.id,
  }, NOW)
  setPlanChecklists(db, ACTOR, special.entryId, [
    { checklistId: clSrc }, { checklistId: clInt }, { checklistId: clNa },
  ], NOW)
  submitSpecialEntry(db, ACTOR, special.entryId, NOW)
  reviewSpecialEntry(db, ACTOR, special.entryId, { decision: 'approve' }, NOW)
  ids.t6 = ensureTask(db, ACTOR, special.entryId, NOW).taskId
  setMembers(db, ACTOR, ids.t6, [SHI.id, ZHANG.id], NOW)
  const specialRows = rowsOf(special.entryId)
  const [rowSrc, rowInt, rowNa] = specialRows
  assignOwner(db, ACTOR, ids.t6, rowSrc!.id, ZHANG.id, NOW)
  assignOwner(db, ACTOR, ids.t6, rowInt!.id, ZHANG.id, NOW)
  assignOwner(db, ACTOR, ids.t6, rowNa!.id, ZHANG.id, NOW)
  dispatch(db, ACTOR, ids.t6, [rowSrc!.id, rowInt!.id, rowNa!.id], NOW)
  ids.ex6_src = executionOfRow(rowSrc!.id).id
  ids.ex6_int = executionOfRow(rowInt!.id).id
  ids.ex6_na = executionOfRow(rowNa!.id).id

  // 5) 评估矩阵（注册期 2027-01-01 至 2027-12-31、统计截止日 2027-06-30——见 BASE 参数）：
  //    任务一（史国向，缺省 2027-03-10）：ORG（组织）1.1 全部不适用；1.5.1 不符合（问题行稍后删）、
  //    1.5.2 不适用、1.5.3 不符合（保留开放问题）、1.5.5 参与同日三候选、其余缺省；追加临时项 T:1。
  fillExecution(ids.ex1_11, SHI, {
    defaultDate: '2027-03-10',
    perKey: Object.fromEntries(activeStandardKeys(ids.ex1_11).map((key) => [key, { conclusion: 'not_applicable' }])),
  })
  fillExecution(ids.ex1_15, SHI, {
    defaultDate: '2027-03-10',
    perKey: {
      'S:ORG 1.5.1': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.2': { conclusion: 'not_applicable' },
      'S:ORG 1.5.3': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.5': { date: '2027-03-20' },
    },
  })
  appendTemporaryItem(db, SHI, ids.ex1_11, {
    requirementText: '引擎矩阵临时核对项。', appendReason: '现场补充核对',
  }, NOW)
  saveAssessment(db, SHI, ids.ex1_11, 'T:1', {
    updatedRevision: itemRow(ids.ex1_11, 'T:1').updatedRevision,
    checklistVersionId: reloadExecution(ids.ex1_11).checklistVersionId,
    conclusion: 'conforming', assessedOn: '2027-03-10',
  }, NOW)
  submit(db, SHI, ids.ex1_11, '2027-03-20T09:00:00.000Z')
  submit(db, SHI, ids.ex1_15, '2027-03-20T09:00:00.000Z')
  review(db, SHI, ids.ex1_11, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  review(db, SHI, ids.ex1_15, { decision: 'approve' }, '2027-03-21T06:00:00.000Z')
  ids.issueT1_151 = issueOf(itemRow(ids.ex1_15, 'S:ORG 1.5.1').id).id
  ids.issueT1_153 = issueOf(itemRow(ids.ex1_15, 'S:ORG 1.5.3').id).id

  //    任务二（张志明，1.1 早于任务一〔2027-01-15〕、1.5 缺省 2027-02-10）：1.5.4 不符合（开放问题——
  //    供「最新评估为符合仍展示」用）、1.5.5 同日、1.5.6 不符合（问题行稍后直改关闭）；复核时间与任务三相同。
  fillExecution(ids.ex2_11, ZHANG, { defaultDate: '2027-01-15' })
  fillExecution(ids.ex2_15, ZHANG, {
    defaultDate: '2027-02-10',
    perKey: {
      'S:ORG 1.5.4': { conclusion: 'neither', draft: true },
      'S:ORG 1.5.5': { date: '2027-03-20' },
      'S:ORG 1.5.6': { conclusion: 'neither', draft: true },
    },
  })
  submit(db, ZHANG, ids.ex2_11, '2027-03-20T09:00:00.000Z')
  submit(db, ZHANG, ids.ex2_15, '2027-03-20T09:00:00.000Z')
  review(db, SHI, ids.ex2_11, { decision: 'approve' }, '2027-03-22T06:00:00.000Z')
  review(db, SHI, ids.ex2_15, { decision: 'approve' }, '2027-03-22T06:00:00.000Z')
  ids.issueT2_154 = issueOf(itemRow(ids.ex2_15, 'S:ORG 1.5.4').id).id
  ids.issueT2_156 = issueOf(itemRow(ids.ex2_15, 'S:ORG 1.5.6').id).id

  //    任务三（史国向，1.1 与 1.5 都早于任务一）：1.5.5 同日参与三候选；复核时间与任务二相同（靠评估标识定序）。
  fillExecution(ids.ex3_11, SHI, { defaultDate: '2027-02-05' })
  fillExecution(ids.ex3_15, SHI, {
    defaultDate: '2027-03-05',
    perKey: { 'S:ORG 1.5.5': { date: '2027-03-20' } },
  })
  submit(db, SHI, ids.ex3_11, '2027-03-20T09:00:00.000Z')
  submit(db, SHI, ids.ex3_15, '2027-03-20T09:00:00.000Z')
  review(db, SHI, ids.ex3_11, { decision: 'approve' }, '2027-03-22T06:00:00.000Z')
  review(db, SHI, ids.ex3_15, { decision: 'approve' }, '2027-03-22T06:00:00.000Z')

  //    任务四（张志明，复核通过但个别日期越界）：1.1 早（2027-01-05）；1.5 缺省最晚（2027-03-25，胜出
  //    1.5.1）、1.5.2—1.5.5 早、1.5.6 晚于统计截止日（2027-09-01）、1.5.7 早于注册期起（2026-12-15）。
  fillExecution(ids.ex4_11, ZHANG, { defaultDate: '2027-01-05' })
  fillExecution(ids.ex4_15, ZHANG, {
    defaultDate: '2027-03-25',
    perKey: {
      'S:ORG 1.5.2': { date: '2027-01-05' },
      'S:ORG 1.5.3': { date: '2027-01-05' },
      'S:ORG 1.5.4': { date: '2027-01-05' },
      'S:ORG 1.5.5': { date: '2027-01-05' },
      'S:ORG 1.5.6': { date: '2027-09-01' },
      'S:ORG 1.5.7': { date: '2026-12-15' },
    },
  })
  submit(db, ZHANG, ids.ex4_11, '2027-03-25T09:00:00.000Z')
  submit(db, ZHANG, ids.ex4_15, '2027-03-25T09:00:00.000Z')
  review(db, SHI, ids.ex4_11, { decision: 'approve' }, '2027-03-26T06:00:00.000Z')
  review(db, SHI, ids.ex4_15, { decision: 'approve' }, '2027-03-26T06:00:00.000Z')

  //    任务五（史国向，填充中、不提交——「未通过复核」的形态）：1.1.1 整项不动（结论与日期全空）、
  //    1.1.2 只给结论不给日期、其余填全（在范围内、资料齐——只剩未复核一条排除原因）。
  fillExecution(ids.ex5_11, SHI, {
    defaultDate: '2027-04-01',
    skip: ['S:ORG 1.1.1'],
    perKey: { 'S:ORG 1.1.2': { omitDate: true } },
  })
  fillExecution(ids.ex5_15, SHI, { defaultDate: '2027-04-01' })

  //    任务六（张志明，专项三张单）：映射源两项「已文件化且已实施」、内部项「符合」、Ed20N 两项「不适用」。
  fillExecution(ids.ex6_src, ZHANG, { defaultDate: '2027-04-10' })
  saveAssessment(db, ZHANG, ids.ex6_int, 'C:1', {
    updatedRevision: itemRow(ids.ex6_int, 'C:1').updatedRevision,
    checklistVersionId: reloadExecution(ids.ex6_int).checklistVersionId,
    conclusion: 'conforming', assessedOn: '2027-04-10',
  }, NOW)
  fillExecution(ids.ex6_na, ZHANG, {
    defaultDate: '2027-04-10',
    perKey: Object.fromEntries(activeStandardKeys(ids.ex6_na).map((key) => [key, { conclusion: 'not_applicable' }])),
  })
  submit(db, ZHANG, ids.ex6_src, '2027-04-11T08:00:00.000Z')
  submit(db, ZHANG, ids.ex6_int, '2027-04-11T08:00:00.000Z')
  submit(db, ZHANG, ids.ex6_na, '2027-04-11T08:00:00.000Z')
  review(db, SHI, ids.ex6_src, { decision: 'approve' }, '2027-04-12T06:00:00.000Z')
  review(db, SHI, ids.ex6_int, { decision: 'approve' }, '2027-04-12T06:00:00.000Z')
  review(db, SHI, ids.ex6_na, { decision: 'approve' }, '2027-04-12T06:00:00.000Z')

  // 6) 跨版映射：已确认沿用（A→X）与未确认（B→Y，实质变化不得沿用——库约束保证 allow_reuse＝0）
  const itemA = ed19.itemIds[0]!
  const itemB = ed19.itemIds[1]!
  const [mapConfirmed] = db.insert(standardItemMapping).values({
    sourceItemId: itemA, targetItemId: libItem(CODE_X, 'Ed18R1').id,
    changeKind: 'unchanged', allowReuse: true, basis: '要求未变，编号换版（演示映射）',
    confirmedBy: adminId, confirmedAt: NOW,
  }).returning({ id: standardItemMapping.id }).all()
  const [mapUnconfirmed] = db.insert(standardItemMapping).values({
    sourceItemId: itemB, targetItemId: libItem(CODE_Y, 'Ed18R1').id,
    changeKind: 'substantive', allowReuse: false, basis: '实质变化，不得沿用（演示映射）',
    confirmedBy: adminId, confirmedAt: NOW,
  }).returning({ id: standardItemMapping.id }).all()
  ids.mapConfirmed = mapConfirmed!.id
  ids.mapUnconfirmed = mapUnconfirmed!.id

  // 7) 直接构造引擎须复查到的异常态（库内直改——构造用，业务链不产生）：
  //    删除任务一 1.5.1 的已入账问题行（引擎复查「不符合无问题行」）；关闭任务二 1.5.6 的问题（已关闭不入快照）。
  db.delete(issue).where(eq(issue.id, ids.issueT1_151)).run()
  db.update(issue).set({ status: 'closed', closedAt: '2027-05-01' }).where(eq(issue.id, ids.issueT2_156)).run()

  // 8) 注册期（工单 01 的服务建——专业范围缺省＝全部适用专业）
  const period = createRegistrationPeriod(db, ACTOR, {
    code: 'RP-2027-ENGINE', name: '2027 引擎演示注册期',
    startsOn: '2027-01-01', endsOn: '2027-12-31',
    standardVersionId: ids.ed18Id,
  }, NOW)
  ids.periodId = period.periodId
}, 300_000)

// ---------- 引擎参数与查找小助手 ----------

/** 基准参数（函数——注册期标识在 beforeAll 建好后才有值）：缺省目标版本与专业范围取注册期值、
 *  统计截止日 2027-06-30、取数时刻与截止日不同值（CR-14「分别表示」的断言前提） */
const baseParams = () => ({ periodId: ids.periodId, cutoffOn: '2027-06-30', now: '2027-07-01T08:00:00.000Z' })
const traceOf = (code: string) => {
  const target = selectPerTarget(db, baseParams()).targets.find((t) => t.targetItemCode === code)
  if (!target) throw new Error(`目标条款 ${code} 不在取数结果里`)
  return target
}
const itemOf = (code: string) => {
  const item = aggregateCoverage(db, baseParams()).items.find((i) => i.targetItemCode === code)
  if (!item) throw new Error(`目标条款 ${code} 不在聚合明细里`)
  return item
}

// ———————————————— 目标条款集与专业收窄 ————————————————

describe('目标条款集（注册期目标版本×适用专业，收窄按 scope 过滤）', () => {
  it('缺省＝注册期范围（全部适用专业，CAB〔客舱〕除外七专业）；目标集＝该版本全部条款', () => {
    const result = selectPerTarget(db, baseParams())
    expect(result.context.disciplines).toHaveLength(7) // 货运七专业（FLT〔飞行〕、ORG〔组织〕…，不含 CAB〔客舱〕）
    expect(result.context.disciplines).not.toContain('CAB')
    expect(result.targets).toHaveLength(77) // ORG（组织）分册 77 条（当前标准库仅此一分册）
    expect(result.targets.every((t) => t.targetItemCode.startsWith('ORG '))).toBe(true)
    expect(result.context).toMatchObject({
      periodCode: 'RP-2027-ENGINE', startsOn: '2027-01-01', endsOn: '2027-12-31',
      standardVersionCode: 'Ed18R1', cutoffOn: '2027-06-30',
    })
  })

  it('专业收窄：FLT（飞行）在 Ed18R1 下无条款→空集；ORG（组织）与缺省集合一致', () => {
    const narrowed = aggregateCoverage(db, { ...baseParams(), disciplines: ['FLT'] })
    expect(narrowed.items).toHaveLength(0)
    const orgOnly = aggregateCoverage(db, { ...baseParams(), disciplines: ['ORG'] })
    expect(orgOnly.items).toHaveLength(77)
    expect(orgOnly.items.map((i) => i.targetItemCode)).toEqual(selectPerTarget(db, baseParams()).targets.map((t) => t.targetItemCode))
  })
})

// ———————————————— 五门槛与排除原因 ————————————————

describe('五门槛过滤与排除原因（CR-03，逐门槛断言文案）', () => {
  const flat = () => collectCandidates(db, baseParams())
  const candidate = (assessmentId: number) => {
    const found = flat().find((c) => c.assessmentId === assessmentId)
    if (!found) throw new Error(`评估 ${assessmentId} 不在候选清单里`)
    return found
  }

  it('门槛①标准来源：内部与临时项不计（CR-05）——临时项 T:1 与内部项 C:1 的评估不在任何候选里；候选总数＝已知矩阵手算', () => {
    const tempRow = itemRow(ids.ex1_11, 'T:1')
    const internalRow = itemRow(ids.ex6_int, 'C:1')
    const all = flat()
    expect(all.find((c) => c.assessmentId === tempRow.id)).toBeUndefined()
    expect(all.find((c) => c.assessmentId === internalRow.id)).toBeUndefined()
    // 手算：ORG（组织）1.1 四项×五任务＋1.5 七项×五任务＋映射两项（A→X、B→Y 各挂一候选）＝20＋35＋2＝57
    expect(all).toHaveLength(57)
  })

  it('门槛④复核通过：填充中（未提交）实例的候选被排除，原因文案「未通过复核」', () => {
    const filled = candidate(itemRow(ids.ex5_15, 'S:ORG 1.5.1').id) // 任务五 1.5.1：资料齐、在范围内、未复核
    expect(filled.exclusionEntries.map((e) => e.reason)).toEqual([CR_EXCLUSION_REASONS.review])
    expect(filled.exclusionEntries[0]?.detail).toContain('未复核通过')
  })

  it('门槛⑤必要字段完整：结论与日期全空／只有结论没有日期——「缺少必要资料」逐条可读（R07〔第 7 轮〕判断题①改对式结构：同类原因可多条明细）', () => {
    const untouched = candidate(itemRow(ids.ex5_11, 'S:ORG 1.1.1').id)
    expect(untouched.exclusionEntries.map((e) => e.reason)).toContain(CR_EXCLUSION_REASONS.fields)
    expect(untouched.exclusionEntries.map((e) => e.reason)).toContain(CR_EXCLUSION_REASONS.review) // 同时候选还未复核——多原因并存
    expect(untouched.exclusionEntries.map((e) => e.detail)).toContain('未填写结论')
    expect(untouched.exclusionEntries.map((e) => e.detail)).toContain('未填实际评估日期')
    const conclusionOnly = candidate(itemRow(ids.ex5_11, 'S:ORG 1.1.2').id)
    expect(conclusionOnly.exclusionEntries.map((e) => e.detail)).toContain('未填实际评估日期')
    expect(conclusionOnly.exclusionEntries.map((e) => e.detail)).not.toContain('未填写结论')
  })

  it('门槛⑤引擎复查：不符合但派生问题行被删——「缺少必要资料」且明细点名问题行缺失', () => {
    const orphan = candidate(itemRow(ids.ex1_15, 'S:ORG 1.5.1').id) // 任务一 1.5.1：neither（均未落实）、问题行已删
    expect(orphan.exclusionEntries.map((e) => e.reason)).toEqual([CR_EXCLUSION_REASONS.fields])
    expect(orphan.exclusionEntries.map((e) => e.detail)).toContain('结论为不符合但没有派生问题行')
  })

  it('门槛⑤库约束兜底：不适用结论直清理由被库拒绝（引擎复查之外的第二道闸）', () => {
    const naRow = itemRow(ids.ex1_11, 'S:ORG 1.1.2')
    expect(naRow.conclusion).toBe('not_applicable')
    expect(() => db.update(assessment).set({ notApplicableReason: null }).where(eq(assessment.id, naRow.id)).run())
      .toThrow(/CHECK|constraint/)
  })

  it('门槛③时间：晚于统计截止日与早于注册期起两种形态——「时间超出范围」明细分别点名', () => {
    const afterCutoff = candidate(itemRow(ids.ex4_15, 'S:ORG 1.5.6').id) // 2027-09-01：期内但晚于截止日
    expect(afterCutoff.exclusionEntries.map((e) => e.reason)).toEqual([CR_EXCLUSION_REASONS.time])
    expect(afterCutoff.exclusionEntries[0]?.detail).toContain('晚于统计截止日 2027-06-30')
    const beforePeriod = candidate(itemRow(ids.ex4_15, 'S:ORG 1.5.7').id) // 2026-12-15：早于注册期起
    expect(beforePeriod.exclusionEntries.map((e) => e.reason)).toEqual([CR_EXCLUSION_REASONS.time])
    expect(beforePeriod.exclusionEntries[0]?.detail).toContain('不在注册期')
  })

  it('R07（第 7 轮）存疑①收口：失效评估行（is_active=0——换版/撤回重建的残留）不入候选与轨迹', () => {
    const stale = itemRow(ids.ex2_11, 'S:ORG 1.1.1') // 任务二 1.1.1：此前在候选里（57 项之一）
    const before = flat()
    expect(before.find((c) => c.assessmentId === stale.id)).toBeDefined()
    db.update(assessment).set({ isActive: false }).where(eq(assessment.id, stale.id)).run()
    try {
      const after = flat()
      expect(after.find((c) => c.assessmentId === stale.id)).toBeUndefined()
      expect(after).toHaveLength(before.length - 1)
    } finally {
      db.update(assessment).set({ isActive: true }).where(eq(assessment.id, stale.id)).run()
    }
  })

  it('R07（第 7 轮）存疑②收口：取数专业只能收窄不能扩大——超出注册期范围的可读拒绝', () => {
    // CAB（客舱）是已知专业但不在适用集（注册期缺省范围）——须拒且不产结果
    expect(() => aggregateCoverage(db, { ...baseParams(), disciplines: ['CAB'] }))
      .toThrow(/超出注册期.*只能收窄不能扩大/)
    // 收窄到 ORG（组织）照常（既有用例的口径不变）
    expect(aggregateCoverage(db, { ...baseParams(), disciplines: ['ORG'] }).items.length).toBeGreaterThan(0)
  })
})

// ———————————————— 稳定选择（同日三候选） ————————————————

describe('稳定选择（CR-02：实际评估日期倒序→复核时间倒序→评估标识倒序）', () => {
  it('同日三候选：复核时间新者胜；复核时间相同按评估标识（建链顺序）定序；被排除候选照常列示但不被采用', () => {
    const trace = traceOf('ORG 1.5.5')
    const t1Row = itemRow(ids.ex1_15, 'S:ORG 1.5.5')
    const t2Row = itemRow(ids.ex2_15, 'S:ORG 1.5.5')
    const t3Row = itemRow(ids.ex3_15, 'S:ORG 1.5.5')
    const t4Row = itemRow(ids.ex4_15, 'S:ORG 1.5.5')
    const t5Row = itemRow(ids.ex5_15, 'S:ORG 1.5.5')
    expect(t3Row.id).toBeGreaterThan(t2Row.id) // 任务三晚建——评估标识更大（定序前提）
    expect(trace.candidates).toHaveLength(5)
    // 候选清单按选择序：任务五日期最晚（2027-04-01）排首但被排除；三个同日候选按复核时间与标识排
    expect(trace.candidates.map((c) => c.assessmentId)).toEqual([t5Row.id, t3Row.id, t2Row.id, t1Row.id, t4Row.id])
    expect(trace.candidates[1]!.reviewedAt).toBe(trace.candidates[2]!.reviewedAt) // 任务二与任务三同复核时间
    expect(trace.candidates.find((c) => c.assessmentId === t5Row.id)!.adopted).toBe(false) // 日期最晚但未复核
    expect(trace.adopted).toMatchObject({ assessmentId: t3Row.id, conclusion: 'documented_implemented' })
    expect(trace.candidates.find((c) => c.assessmentId === t3Row.id)!.adopted).toBe(true)
    expect(trace.candidates.filter((c) => c.adopted)).toHaveLength(1) // 同条款只取一
  })

  it('重复调用结果一致（确定性）；轨迹字段齐备（实例、任务、实际日期、复核时间）', () => {
    const again = traceOf('ORG 1.5.5')
    const t3Row = itemRow(ids.ex3_15, 'S:ORG 1.5.5')
    expect(again.adopted!.assessmentId).toBe(t3Row.id)
    expect(again.adopted).toMatchObject({
      executionId: ids.ex3_15, assessedOn: '2027-03-20', reviewedAt: '2027-03-22T06:00:00.000Z',
      submissionId: expect.any(Number), mappingId: null, link: 'direct',
    })
    const taskRow = db.select().from(auditTask).where(eq(auditTask.id, ids.t3)).limit(1).all()[0]!
    expect(again.candidates.find((c) => c.assessmentId === t3Row.id)!.taskCode).toBe(taskRow.code)
  })
})

// ———————————————— 映射沿用（确认记录第 26 项） ————————————————

describe('跨版映射：已确认计入、未确认不计且轨迹注明、原评估来源不改', () => {
  it('已确认映射（要求未变）：候选计入目标条款、被采用、mapping_id（映射标识）记依据', () => {
    const x = traceOf(CODE_X)
    const srcRow = itemRow(ids.ex6_src, 'S:ORG 9.9.1')
    expect(x.adopted).toMatchObject({
      assessmentId: srcRow.id, mappingId: ids.mapConfirmed, link: 'mapping',
      conclusion: 'documented_implemented', assessedOn: '2027-04-10',
    })
    expect(x.candidates.find((c) => c.assessmentId === srcRow.id)!.exclusionEntries).toEqual([])
  })

  it('未确认映射（实质变化不得沿用）：候选不计入、轨迹注明「版本不匹配」且带映射标识', () => {
    const y = traceOf(CODE_Y)
    const srcRow = itemRow(ids.ex6_src, 'S:ORG 9.9.2')
    expect(y.adopted).toBeNull() // 未覆盖
    const candidate = y.candidates.find((c) => c.assessmentId === srcRow.id)!
    expect(candidate).toBeDefined()
    expect(candidate.exclusionEntries.map((e) => e.reason)).toEqual([CR_EXCLUSION_REASONS.version])
    expect(candidate.mappingId).toBe(ids.mapUnconfirmed)
    expect(candidate.exclusionEntries[0]?.detail).toContain('未确认沿用')
  })

  it('沿用不改原评估来源：评估行的条款引用仍是源版本条款（引擎纯读不回写）', () => {
    const srcRow = itemRow(ids.ex6_src, 'S:ORG 9.9.1')
    const after = db.select().from(assessment).where(eq(assessment.id, srcRow.id)).limit(1).all()[0]!
    expect(after.standardItemId).toBe(srcRow.standardItemId) // 仍指 Ed19D 的源条款
  })
})

// ———————————————— 计数口径与聚合（手工重算比对） ————————————————

describe('计数口径与聚合（CR-04、确认记录第 16 项；聚合数＝明细计数手工重算）', () => {
  it('整体计数＝已知矩阵手算：总数 77、有效不适用 5（双排除）、已审适用 7、未覆盖 65、不符合 1', () => {
    // 手算：ORG（组织）1.1 四项全不适用＋1.5.2 不适用＝5；已审＝1.5.1/1.5.3/1.5.4/1.5.5/1.5.6/1.5.7＋
    // 映射目标 X＝7；未覆盖＝77−5−7＝65（含未确认映射的 Y）；不符合＝1.5.3（neither〔均未落实〕）
    const agg = aggregateCoverage(db, baseParams())
    expect(agg.overall).toMatchObject({
      totalTargets: 77, validNotApplicable: 5, applicable: 72,
      auditedApplicable: 7, uncovered: 65, nonconforming: 1,
    })
    expect(agg.overall.coverageRate).toBe(Math.round((7 / 72) * 10000) / 10000)
    expect(agg.overall.coverageLabel).toBe('9.7%')
  })

  it('聚合数＝明细计数手工重算（同源：分组数字从 items 重算一致）', () => {
    const agg = aggregateCoverage(db, baseParams())
    expect(agg.items).toHaveLength(77)
    const recount = {
      total: agg.items.length,
      na: agg.items.filter((i) => i.category === 'valid_not_applicable').length,
      audited: agg.items.filter((i) => i.category === 'audited_applicable').length,
      uncovered: agg.items.filter((i) => i.category === 'uncovered').length,
      nonconforming: agg.items.filter((i) => i.nonconforming).length,
    }
    expect(recount).toEqual({
      total: agg.overall.totalTargets, na: agg.overall.validNotApplicable,
      audited: agg.overall.auditedApplicable, uncovered: agg.overall.uncovered,
      nonconforming: agg.overall.nonconforming,
    })
    // 按专业分组从明细重算（当前仅 ORG〔组织〕一分册）
    expect(agg.groups).toHaveLength(1)
    expect(agg.groups[0]).toMatchObject({ disciplineCode: 'ORG', disciplineName: '组织与管理', totalTargets: 77, auditedApplicable: 7 })
    const orgItems = agg.items.filter((i) => i.disciplineCode === 'ORG')
    expect(agg.groups[0]!.auditedApplicable).toBe(orgItems.filter((i) => i.category === 'audited_applicable').length)
  })

  it('有效不适用从分子分母均排除；有效不符合也属已审（已审不等于符合）', () => {
    expect(itemOf('ORG 1.1.1').category).toBe('valid_not_applicable')
    expect(itemOf('ORG 1.5.2').category).toBe('valid_not_applicable')
    const nonconforming = itemOf('ORG 1.5.3')
    expect(nonconforming.category).toBe('audited_applicable') // 不符合也算已审
    expect(nonconforming.nonconforming).toBe(true)
    expect(nonconforming.conclusion).toBe('neither')
  })

  it('逐条款采用事实：各场景条款的被采用评估与来源（分工人、实际日期）对得上', () => {
    expect(itemOf('ORG 1.5.1')).toMatchObject({
      category: 'audited_applicable', assessedOn: '2027-03-25', assigneeName: '张志明', // 任务四最晚且有效
    })
    expect(itemOf('ORG 1.1.2')).toMatchObject({ category: 'valid_not_applicable', conclusionLabel: '不适用' })
    expect(itemOf('ORG 1.5.4')).toMatchObject({ category: 'audited_applicable', conclusion: 'documented_implemented' })
    expect(itemOf(CODE_Y).category).toBe('uncovered') // 未确认映射→未覆盖
    expect(itemOf('ORG 2.1.1').category).toBe('uncovered') // 从未安排的检查单条款→未覆盖
  })

  it('collectCandidates 与 selectPerTarget 同一份取数（扁平清单＝逐条款候选之和）', () => {
    const selection = selectPerTarget(db, baseParams())
    expect(collectCandidates(db, baseParams())).toHaveLength(selection.targets.reduce((n, t) => n + t.candidates.length, 0))
  })
})

// ———————————————— 关联未关闭问题（CR-06、CR-14） ————————————————

describe('关联未关闭问题（CR-06：最新评估为符合仍展示；CR-14：取数时间与截止日分别表示）', () => {
  it('最新评估为符合的条款仍展示未关闭问题（任务一 1.5.4 符合、任务二早先的不符合问题未关闭）', () => {
    const trace = traceOf('ORG 1.5.4')
    expect(trace.adopted!.conclusion).toBe('documented_implemented')
    expect(trace.relatedIssues).toHaveLength(1)
    expect(trace.relatedIssues[0]).toMatchObject({
      issueId: ids.issueT2_154, assessmentId: itemRow(ids.ex2_15, 'S:ORG 1.5.4').id,
      category: 'finding', discoveredOn: '2027-02-10', status: expect.not.stringContaining('closed'),
      severity: 2, likelihood: 3, riskValue: 6, departmentId: unitNJ,
    })
  })

  it('当前不符合条款的开放问题在快照里（1.5.3）；已关闭问题不入快照（1.5.6）；被删问题行不再出现（1.5.1）', () => {
    expect(traceOf('ORG 1.5.3').relatedIssues.map((r) => r.issueId)).toEqual([ids.issueT1_153])
    expect(traceOf('ORG 1.5.6').relatedIssues).toEqual([]) // 任务二的问题已直改关闭
    expect(traceOf('ORG 1.5.1').relatedIssues).toEqual([]) // 任务一的问题行已删
  })

  it('问题状态取数时间与评估截止日分别给出（不把当前状态误称历史状态）', () => {
    const result = selectPerTarget(db, baseParams())
    expect(result.issueStateCapturedAt).toBe('2027-07-01T08:00:00.000Z')
    expect(result.context.cutoffOn).toBe('2027-06-30')
    expect(result.issueStateCapturedAt).not.toBe(result.context.cutoffOn)
  })
})

// ———————————————— 全不适用集与空集的「—」 ————————————————

describe('适用条款数为 0 时「—（无适用条款）」（不显示 0% 或 100%）', () => {
  it('全不适用集：目标版本换成只有不适用结论的 Ed20N——双排除后适用为 0，整体与分组都给标记', () => {
    const agg = aggregateCoverage(db, { ...baseParams(), standardVersionId: ids.ed20Id })
    expect(agg.items.map((i) => i.targetItemCode)).toEqual(['ORG 8.8.1', 'ORG 8.8.2'])
    expect(agg.overall).toMatchObject({
      totalTargets: 2, validNotApplicable: 2, applicable: 0, auditedApplicable: 0, uncovered: 0,
      coverageRate: null, coverageLabel: NO_APPLICABLE_ITEMS_LABEL,
    })
    expect(agg.groups[0]!.coverageLabel).toBe(NO_APPLICABLE_ITEMS_LABEL)
  })

  it('空集：专业收窄到无条款的 FLT（飞行）——目标集为空同样给标记、分组清单为空', () => {
    const agg = aggregateCoverage(db, { ...baseParams(), disciplines: ['FLT'] })
    expect(agg.overall).toMatchObject({ totalTargets: 0, applicable: 0, coverageRate: null })
    expect(agg.overall.coverageLabel).toBe(NO_APPLICABLE_ITEMS_LABEL)
    expect(agg.groups).toEqual([])
  })
})

// ———————————————— 推导不回写（引擎跑前后业务表零变化） ————————————————

describe('推导不回写（domain-003 同款：引擎纯读）', () => {
  it('三个导出函数跑遍后：逐表行数与关键表整行内容零变化', () => {
    const allTables = (sqlite.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as { name: string }[])
      .map((r) => r.name).sort()
    expect(allTables.length).toBeGreaterThan(40) // 48 表基线（不含迁移元表也应有四十余张）
    const countsBefore = Object.fromEntries(allTables.map((t) => [t, (sqlite.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n]))
    const DUMP_TABLES = [
      'assessment', 'issue', 'checklist_execution', 'execution_submission', 'audit_report', 'report_assessment',
      'registration_period', 'standard_item_mapping', 'business_event', 'audit_item', 'audit_task',
      'checklist', 'checklist_version',
    ]
    const dump = () => Object.fromEntries([...new Set(DUMP_TABLES)].map((t) => [t, sqlite.prepare(`select * from ${t} order by id`).all()]))
    const rowsBefore = dump()

    selectPerTarget(db, baseParams())
    aggregateCoverage(db, baseParams())
    collectCandidates(db, baseParams())
    aggregateCoverage(db, { ...baseParams(), disciplines: ['FLT'] })
    aggregateCoverage(db, { ...baseParams(), standardVersionId: ids.ed20Id })

    expect(Object.fromEntries(allTables.map((t) => [t, (sqlite.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n]))).toEqual(countsBefore)
    expect(dump()).toEqual(rowsBefore)
  })
})

// ———————————————— 入参校验 ————————————————

describe('入参校验（被拒给可读原因；找不到给 404 形态）', () => {
  it('坏统计截止日、空专业范围被拒；注册期与目标版本不存在分别报「不存在」', () => {
    expect(() => selectPerTarget(db, { ...baseParams(), cutoffOn: '2027-13-99' })).toThrow(CrEngineRejected)
    expect(() => selectPerTarget(db, { ...baseParams(), cutoffOn: '2027-02-30' })).toThrow(/真实日历日/)
    expect(() => aggregateCoverage(db, { ...baseParams(), disciplines: [] })).toThrow(CrEngineRejected)
    expect(() => selectPerTarget(db, { ...baseParams(), periodId: 999999 })).toThrow(CrEngineNotFound)
    expect(() => selectPerTarget(db, { ...baseParams(), standardVersionId: 999999 })).toThrow(CrEngineNotFound)
  })
})
