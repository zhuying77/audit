// 审计计划演示数据充实（2026-11-30，用户指示「对整个演示部分的功能验证，并充实演示数据」）：
// 在演示主链（data/demo-walk.ts：南京补充批次 AP-2026-001 → 问题 → 确认单）之上，按需求第 7 章（PLAN-01—23）
// 把计划模块各页签都需要看到的状态补齐——全部经服务层、按真实流程走，不直接写表：
//   ① 2026 年度运行质量审计计划（已发布，7 个条目）：覆盖执行跟踪的各种状态——
//      3 月机务已完成；6 月飞行已完成并入账 1 条问题；9 月签派执行中且已逾期；11 月地面保障已下发待实施（临期）；
//      12 月安保已排期未下发；12 月货运未分解；10 月飞机维修部部分调减（调减申请已批准）＋货运条目一条调减待审批
//   ② 2026 年度航站补充审计计划（审批中）——「计划审批」页签有内容
//   ③ 2027 年度运行质量审计计划（编制中，含全面审计七专业）——「计划编制」页签有内容
//   ④ 专项：外委单位冬季运行保障专项审计（已批准并下发）、南京分公司应急响应专项审计（草稿）
// 人员一律取自种子账号，检查单负责人都持有对应专业的授权（下发时服务端校验授权与期限，不满足不得下发）。
// 时间：业务事件按真实时钟落库（与 demo-walk 同法，严格递增）；评估的「实际评估日期」按计划月份填当时的日期。
//
// 运行（仓库根目录，须先跑过 tools/init-standard-library.ts——要八个专业的标准检查单）：
//   npx tsx tools/demo-plan-data.ts
//   DATABASE_URL 与 UPLOAD_DIR 必须显式给出：同属演练（data/test- 前缀）或同属真实（./data/audit.db 与 ./data/uploads，
//   且另设 DEMO_ALLOW_REAL_DATA=1——须经用户确认）。已有「2026 年度运行质量审计计划」批次即拒绝，不重复造数。
import { existsSync } from 'node:fs'
import { asc, eq, like } from 'drizzle-orm'
import { useDb } from '../server/db'
import {
  appUser, assessment, auditPlanBatch, auditPlanEntry, auditTask, checklist, checklistExecution, issue, organization, planChange,
  planChecklist,
} from '../server/db/schema'
import { displayNoOf, parseSourceSnapshot, saveAssessment } from '../server/utils/execution-service'
import {
  createBatch, createReduction, publishPlanBatch, reviewBatch, reviewReduction, reviewSpecialEntry, setPlanChecklists,
  submitBatch, submitReduction, submitSpecialEntry, upsertEntry,
} from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, savePreparation, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { review, submit } from '../server/utils/submission-service'
import { todayInChina } from '../shared/utils/china-date'

// ---------- 运行保护（与 demo-walk、init-standard-library 同一套） ----------
const strip = (value: string) => value.replace(/^\.\//, '')
const dbUrl = process.env.DATABASE_URL ? strip(process.env.DATABASE_URL) : ''
const uploadDir = process.env.UPLOAD_DIR ? strip(process.env.UPLOAD_DIR) : ''
const rehearsal = dbUrl.startsWith('data/test-') && uploadDir.startsWith('data/test-')
const real = process.env.DEMO_ALLOW_REAL_DATA === '1' && dbUrl === 'data/audit.db' && uploadDir === 'data/uploads'
if (!rehearsal && !real) {
  console.error('拒绝运行：DATABASE_URL 与 UPLOAD_DIR 必须显式给出，且同属演练（都指向 data/test- 前缀）'
    + '或同属真实（./data/audit.db 与 ./data/uploads，并另设 DEMO_ALLOW_REAL_DATA=1——须经用户确认）。')
  process.exit(2)
}
if (!existsSync('server/db/schema.ts')) {
  console.error('拒绝运行：请在仓库根目录运行（当前目录下找不到 server/db/schema.ts）。')
  process.exit(2)
}

const db = useDb(process.env.DATABASE_URL)
const mode = real ? '真实开发库' : '演练副本'
const log = (step: string, detail: string) => console.log(`[${mode}] ${step}：${detail}`)
function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

let lastStamp = new Date(0).toISOString()
const stamp = () => {
  const moment = new Date().toISOString()
  lastStamp = moment > lastStamp ? moment : new Date(new Date(lastStamp).getTime() + 1).toISOString()
  return lastStamp
}
const today = todayInChina(new Date())

type Actor = { id: number; account: string; displayName: string | null }
const userOf = (account: string): Actor => {
  const row = db.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName, status: appUser.status })
    .from(appUser).where(eq(appUser.account, account)).limit(1).all()[0]
  expect(row && row.status === 'active', `账号 ${account} 不存在或不在用`)
  return { id: row.id, account: row.account, displayName: row.displayName }
}
const unitOf = (code: string) => {
  const row = db.select({ id: organization.id, name: organization.name }).from(organization).where(eq(organization.code, code)).limit(1).all()[0]
  expect(row, `组织 ${code} 不存在`)
  return row
}
/** 某专业的标准检查单，按编号排序取第 skip 张起的 n 张（检查单编号形如「MNT 1.1」） */
const checklistsOf = (discipline: string, n: number, skip = 0): number[] => {
  const rows = db.select({ id: checklist.id, code: checklist.code }).from(checklist)
    .where(like(checklist.code, `${discipline} %`)).orderBy(asc(checklist.id)).all()
    .filter((r) => r.code.startsWith(`${discipline} `))
  expect(rows.length >= skip + n, `专业 ${discipline} 的标准检查单不够 ${skip + n} 张（实际 ${rows.length}）——先跑 tools/init-standard-library.ts`)
  return rows.slice(skip, skip + n).map((r) => r.id)
}
const codeOf = (checklistId: number) => db.select({ code: checklist.code }).from(checklist).where(eq(checklist.id, checklistId)).all()[0]!.code

const ADMIN = userOf('admin')

// ---------- 小流程 ----------

interface EntrySpec {
  name: string; unit: string; type: 'FA' | 'SA' | 'SP' | 'AO' | 'AI'; disciplines: string[]
  from: string; until: string; leader: Actor; background: string; checklists: number[]
}
function addEntry(batchId: number | null, spec: EntrySpec) {
  const saved = upsertEntry(db, ADMIN, {
    sourceType: batchId === null ? 'special' : 'annual', batchId,
    name: spec.name, auditedUnitId: unitOf(spec.unit).id, auditType: spec.type, disciplineCodes: spec.disciplines,
    plannedMonthFrom: spec.from, plannedMonthUntil: spec.until, proposedLeaderId: spec.leader.id, background: spec.background,
  }, stamp())
  setPlanChecklists(db, ADMIN, saved.entryId, spec.checklists.map((checklistId) => ({ checklistId })), stamp())
  return saved
}
const planRowsOf = (entryId: number) => db.select({ id: planChecklist.id, checklistId: planChecklist.checklistId, status: planChecklist.status })
  .from(planChecklist).where(eq(planChecklist.planEntryId, entryId)).orderBy(asc(planChecklist.id)).all()

/** 排期建任务：成员、任务期、组长、每张检查单的计划执行日与负责人；dispatchRows 给出要下发的计划行 */
function arrange(entryId: number, opts: {
  leader: Actor; members: Actor[]; owner: Actor; start: string; end: string; dispatchCount: number | 'none'; preparation?: string[]
}) {
  const task = ensureTask(db, ADMIN, entryId, stamp())
  setMembers(db, ADMIN, task.taskId, [opts.leader.id, ...opts.members.map((m) => m.id)], stamp())
  const rows = planRowsOf(entryId).filter((r) => r.status === 'active')
  const dates: Record<string, string> = {}
  for (const row of rows) dates[String(row.id)] = opts.start
  updateSchedule(db, ADMIN, task.taskId, { startDate: opts.start, endDate: opts.end, leaderId: opts.leader.id, dates }, stamp())
  for (const row of rows) assignOwner(db, ADMIN, task.taskId, row.id, opts.owner.id, stamp())
  if (opts.preparation) {
    savePreparation(db, ADMIN, task.taskId, opts.preparation.map((content, i) => ({
      category: ['审前通知', '资料调阅', '文件审查'][i % 3], content, date: opts.start,
    })), stamp())
  }
  if (opts.dispatchCount !== 'none') {
    const picked = rows.slice(0, opts.dispatchCount).map((r) => r.id)
    const outcome = dispatch(db, ADMIN, task.taskId, picked, stamp())
    expect(outcome.dispatchedCount === picked.length, `任务 ${task.code} 应下发 ${picked.length} 张，实际 ${outcome.dispatchedCount}`)
  }
  return { ...task, rows }
}

const executionOf = (planChecklistId: number) => {
  const row = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, planChecklistId)).limit(1).all()[0]
  expect(row, `计划行 ${planChecklistId} 没有执行实例`)
  return row
}

/**
 * 填一张检查单：全部条款「已文件化且已实施」（带依据文件与审计行动），可指定一条为问题（已文件化未实施＋问题草稿）；
 * limit 给出时只填前 limit 项（模拟填写中）。返回填写的项数
 */
function fill(planChecklistId: number, owner: Actor, assessedOn: string, opts: {
  refs: string[]; actions: string[]; finding?: { index: number; comment: string; fact: string; severity: number; likelihood: number; departmentId: number; responsibleId: number }
  limit?: number
}) {
  const execution = executionOf(planChecklistId)
  const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
  expect(items.length > 0, `实例 ${execution.id} 没有评估行`)
  const count = opts.limit === undefined ? items.length : Math.min(opts.limit, items.length)
  for (const [i, item] of items.slice(0, count).entries()) {
    const isFinding = opts.finding && i === opts.finding.index
    saveAssessment(db, owner, execution.id, item.itemKey, {
      updatedRevision: item.updatedRevision,
      checklistVersionId: execution.checklistVersionId,
      assessedOn,
      ...(isFinding
        ? {
            conclusion: 'documented_only', comment: opts.finding!.comment, referenceDocuments: opts.refs, actions: opts.actions,
            draftIssue: {
              fact: opts.finding!.fact, severity: opts.finding!.severity, likelihood: opts.finding!.likelihood,
              departmentId: opts.finding!.departmentId, responsiblePersonId: opts.finding!.responsibleId,
            },
          }
        : { conclusion: 'documented_implemented', referenceDocuments: opts.refs, actions: opts.actions }),
    }, stamp())
  }
  return { execution, count, total: items.length, displayNo: displayNoOf(items[0]!, parseSourceSnapshot(items[0]!.sourceSnapshotJson)) }
}
function submitAndApprove(planChecklistId: number, owner: Actor, leader: Actor, comment: string) {
  const execution = executionOf(planChecklistId)
  const outcome = submit(db, owner, execution.id, stamp())
  review(db, leader, execution.id, { decision: 'approve', comment }, stamp())
  return outcome
}

async function main() {
  log('运行基准', `今天 ${today}；运行时刻 ${stamp()}`)
  const existing = db.select({ id: auditPlanBatch.id }).from(auditPlanBatch).where(eq(auditPlanBatch.name, '2026 年度运行质量审计计划')).all()
  expect(existing.length === 0, '已有「2026 年度运行质量审计计划」批次——本脚本只跑一次，不重复造数')

  const LI_WB = userOf('liwenbin'); const WANG_LU = userOf('wanglu')
  const WANG_HW = userOf('wanghongwei'); const GUO_LEI = userOf('guolei')
  const CHEN = userOf('chenwenxuan')
  const ZHANG_ZM = userOf('zhangzhiming'); const ZHANG_YY = userOf('zhangyuanyi')
  const RU = userOf('rujin'); const XUE = userOf('xuexiaoqing')
  const GUO_HUA = userOf('guohua'); const LI_GZ = userOf('liguozhen')
  const SHI = userOf('shiguoxiang')

  // ================= ① 2026 年度运行质量审计计划（已发布） =================
  const y26 = createBatch(db, ADMIN, { planYear: 2026, name: '2026 年度运行质量审计计划' }, stamp())
  const e = {
    mnt: addEntry(y26.batchId, {
      name: '机务工程部维修管理系统审计', unit: 'JWGC', type: 'SA', disciplines: ['MNT'], from: '2026-03', until: '2026-03',
      leader: LI_WB, checklists: checklistsOf('MNT', 2),
      background: '年度例行系统审计：维修管理体系与维修方案管理，覆盖适航责任、维修方案两个子部分。',
    }),
    flt: addEntry(y26.batchId, {
      name: '飞行部飞行运行系统审计', unit: 'FXB', type: 'SA', disciplines: ['FLT'], from: '2026-06', until: '2026-06',
      leader: WANG_HW, checklists: checklistsOf('FLT', 2),
      background: '年度例行系统审计：飞行运行管理与文件体系。',
    }),
    dsp: addEntry(y26.batchId, {
      name: '运行控制中心签派系统审计', unit: 'YXKZ', type: 'SA', disciplines: ['DSP'], from: '2026-09', until: '2026-09',
      leader: CHEN, checklists: checklistsOf('DSP', 2),
      background: '年度例行系统审计：运行控制与签派管理。',
    }),
    mntRepair: addEntry(y26.batchId, {
      name: '飞机维修部维修实施系统审计', unit: 'FJWX', type: 'SA', disciplines: ['MNT'], from: '2026-10', until: '2026-10',
      leader: RU, checklists: checklistsOf('MNT', 2, 2),
      background: '年度例行系统审计：维修实施与记录管理。',
    }),
    grh: addEntry(y26.batchId, {
      name: '网络保障部地面保障系统审计', unit: 'WLBZ', type: 'SA', disciplines: ['GRH'], from: '2026-11', until: '2026-11',
      leader: ZHANG_ZM, checklists: checklistsOf('GRH', 2),
      background: '年度例行系统审计：地面操作管理与站坪安全。',
    }),
    sec: addEntry(y26.batchId, {
      name: '保卫部航空安保系统审计', unit: 'BWB', type: 'SA', disciplines: ['SEC'], from: '2026-12', until: '2026-12',
      leader: GUO_HUA, checklists: checklistsOf('SEC', 2),
      background: '年度例行系统审计：安保管理体系与培训。',
    }),
    cgo: addEntry(y26.batchId, {
      name: '网络保障部货邮运输系统审计', unit: 'WLBZ', type: 'SA', disciplines: ['CGO'], from: '2026-12', until: '2026-12',
      leader: LI_GZ, checklists: checklistsOf('CGO', 2),
      background: '年度例行系统审计：货邮运输管理与危险品。',
    }),
  }
  submitBatch(db, ADMIN, y26.batchId, stamp())
  reviewBatch(db, ADMIN, y26.batchId, { decision: 'return', comment: '飞行部审计请补充背景说明中的重点关注事项后重新提交。' }, stamp())
  submitBatch(db, ADMIN, y26.batchId, stamp())
  reviewBatch(db, ADMIN, y26.batchId, { decision: 'approve', comment: '同意。七项系统审计覆盖适用专业，组长人选与月份安排合理。' }, stamp())
  publishPlanBatch(db, ADMIN, y26.batchId, stamp())
  log('年度计划', `批次 ${y26.code}「2026 年度运行质量审计计划」7 个条目：提交 → 退回 → 重提 → 批准 → 发布`)

  // —— 3 月机务：已完成（两张全部提交、组长复核通过） ——
  const tMnt = arrange(e.mnt.entryId, { leader: LI_WB, members: [WANG_LU], owner: WANG_LU, start: '2026-03-16', end: '2026-03-20', dispatchCount: 2,
    preparation: ['3 月 9 日向机务工程部发出审计通知', '调阅维修管理手册与 2025 年度维修方案', '审前文件审查：适航责任分工'] })
  for (const row of tMnt.rows) {
    fill(row.id, WANG_LU, '2026-03-18', { refs: ['《维修管理手册》第 2 章', '2025 年度维修方案'], actions: ['访谈机务工程部负责人', '抽查维修方案修订记录 5 份'] })
    submitAndApprove(row.id, WANG_LU, LI_WB, '同意，依据充分。')
  }
  log('执行', `${tMnt.code}（3 月机务）：${tMnt.rows.map((r) => codeOf(r.checklistId!)).join('、')} 已提交并复核通过——已完成`)

  // —— 6 月飞行：已完成，一条发现项入账 ——
  const tFlt = arrange(e.flt.entryId, { leader: WANG_HW, members: [GUO_LEI], owner: GUO_LEI, start: '2026-06-15', end: '2026-06-19', dispatchCount: 2 })
  const fxb = unitOf('FXB')
  let fltIssue = ''
  for (const [i, row] of tFlt.rows.entries()) {
    fill(row.id, GUO_LEI, '2026-06-16', {
      refs: ['《飞行运行手册》第 1 章', '飞行部质量管理程序'], actions: ['访谈飞行部质量经理', '抽查飞行运行文件 4 份'],
      finding: i === 1 ? {
        index: 0, comment: '程序已文件化，抽查记录未见按程序执行的复核签字。',
        fact: '飞行部《飞行运行文件管理程序》规定文件修订须经质量经理复核签字，抽查 2026 年 4—5 月修订的 6 份运行文件，'
          + '其中 2 份修订记录缺少复核签字，修订内容已下发使用。',
        severity: 3, likelihood: 3, departmentId: fxb.id, responsibleId: WANG_HW.id,
      } : undefined,
    })
    const outcome = submitAndApprove(row.id, GUO_LEI, WANG_HW, i === 1 ? '同意。文件修订复核问题事实清楚，转入事实确认。' : '同意。')
    if (outcome.registeredIssues.length) fltIssue = outcome.registeredIssues[0]!.number
  }
  expect(fltIssue, '飞行审计应入账 1 条问题')
  log('执行', `${tFlt.code}（6 月飞行）：两张已提交复核通过；入账问题 ${fltIssue}（待现场确认）`)

  // —— 9 月签派：一张已完成、一张填写中——任务期已过（逾期） ——
  const tDsp = arrange(e.dsp.entryId, { leader: CHEN, members: [], owner: CHEN, start: '2026-09-14', end: '2026-09-18', dispatchCount: 2 })
  fill(tDsp.rows[0]!.id, CHEN, '2026-09-15', { refs: ['《运行控制手册》第 1 章'], actions: ['访谈运行控制中心主任', '抽查签派放行记录 10 份'] })
  submitAndApprove(tDsp.rows[0]!.id, CHEN, CHEN, '同意。')
  const partial = fill(tDsp.rows[1]!.id, CHEN, '2026-09-16', { refs: ['《运行控制手册》第 3 章'], actions: ['抽查运行控制记录'], limit: 2 })
  log('执行', `${tDsp.code}（9 月签派）：一张已完成，${codeOf(tDsp.rows[1]!.checklistId!)} 填写中 ${partial.count}/${partial.total}——任务期 9 月已过，逾期`)

  // —— 10 月飞机维修部：一张已完成，另一张经调减申请批准移出范围 ——
  const repairRows = planRowsOf(e.mntRepair.entryId)
  const reduction = createReduction(db, ADMIN, e.mntRepair.entryId, {
    planChecklistIds: [repairRows[1]!.id],
    reason: '飞机维修部 10 月承接 2 架飞机定检，维修记录管理部分改在 2027 年度全面审计中覆盖，本年度调减。',
  }, stamp())
  submitReduction(db, ADMIN, reduction.changeId, stamp())
  reviewReduction(db, ADMIN, reduction.changeId, { decision: 'approve', comment: '同意调减，2027 年度全面审计覆盖。' }, stamp())
  const tRepair = arrange(e.mntRepair.entryId, { leader: RU, members: [XUE], owner: XUE, start: '2026-10-19', end: '2026-10-23', dispatchCount: 1 })
  fill(tRepair.rows[0]!.id, XUE, '2026-10-20', { refs: ['《维修工程管理手册》第 4 章'], actions: ['现场观察定检作业', '抽查工卡 8 份'] })
  submitAndApprove(tRepair.rows[0]!.id, XUE, RU, '同意。')
  log('执行', `${tRepair.code}（10 月飞机维修部）：${codeOf(repairRows[1]!.checklistId!)} 调减已批准；另一张已完成`)

  // —— 11 月地面保障：已下发、未实施（任务期临近结束） ——
  const tGrh = arrange(e.grh.entryId, { leader: ZHANG_ZM, members: [ZHANG_YY], owner: ZHANG_YY, start: '2026-11-30', end: '2026-12-04', dispatchCount: 2,
    preparation: ['11 月 23 日向网络保障部发出审计通知', '调阅地面操作手册与站坪安全检查记录'] })
  log('执行', `${tGrh.code}（11 月地面保障）：两张已下发给 ${ZHANG_YY.displayName}，待实施`)

  // —— 12 月安保：已排期、负责人已定，未下发 ——
  const tSec = arrange(e.sec.entryId, { leader: GUO_HUA, members: [], owner: GUO_HUA, start: '2026-12-14', end: '2026-12-18', dispatchCount: 'none' })
  log('执行', `${tSec.code}（12 月安保）：已排期、负责人 ${GUO_HUA.displayName}，未下发`)

  // —— 12 月货运：未分解；一条调减申请审批中（「计划变更」页签的待审批） ——
  const cgoRows = planRowsOf(e.cgo.entryId)
  const pending = createReduction(db, ADMIN, e.cgo.entryId, {
    planChecklistIds: [cgoRows[1]!.id],
    reason: '网络保障部 12 月货运旺季，危险品部分改由 2027 年 3 月专项审计覆盖，申请本年度调减。',
  }, stamp())
  submitReduction(db, ADMIN, pending.changeId, stamp())
  log('计划变更', `货运条目 ${e.cgo.code} 调减申请已提交，待审批`)

  // ================= ② 2026 年度航站补充审计计划（审批中） =================
  const sup = createBatch(db, ADMIN, { planYear: 2026, name: '2026 年度航站补充审计计划' }, stamp())
  addEntry(sup.batchId, {
    name: '南京分公司驻站机构审计', unit: 'NJFGS', type: 'AI', disciplines: ['GRH', 'CGO'], from: '2026-12', until: '2026-12',
    leader: LI_GZ, checklists: [...checklistsOf('GRH', 1, 2), ...checklistsOf('CGO', 1, 2)],
    background: '南京分公司航站驻站机构的地面保障与货邮运输管理，年底前补充安排。',
  })
  submitBatch(db, ADMIN, sup.batchId, stamp())
  log('年度计划', `批次 ${sup.code}「2026 年度航站补充审计计划」已提交，审批中`)

  // ================= ③ 2027 年度运行质量审计计划（编制中） =================
  const y27 = createBatch(db, ADMIN, { planYear: 2027, name: '2027 年度运行质量审计计划' }, stamp())
  addEntry(y27.batchId, {
    name: '公司运行体系全面审计', unit: 'CPA', type: 'FA', disciplines: ['ORG', 'FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'],
    from: '2027-03', until: '2027-05', leader: SHI,
    checklists: ['ORG', 'FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'].flatMap((d) => checklistsOf(d, 1)),
    background: '2027 年度全面审计：覆盖适用七专业，为 IOSA（国际航协运行安全审计）换证审计做准备。',
  })
  addEntry(y27.batchId, {
    name: '机务工程部维修管理系统审计', unit: 'JWGC', type: 'SA', disciplines: ['MNT'], from: '2027-06', until: '2027-06',
    leader: LI_WB, checklists: checklistsOf('MNT', 2, 4), background: '年度例行系统审计。',
  })
  addEntry(y27.batchId, {
    name: '飞行技术部飞行训练系统审计', unit: 'FXJS', type: 'SA', disciplines: ['FLT'], from: '2027-07', until: '2027-07',
    leader: WANG_HW, checklists: checklistsOf('FLT', 2, 2), background: '年度例行系统审计：飞行训练与资格管理。',
  })
  log('年度计划', `批次 ${y27.code}「2027 年度运行质量审计计划」编制中：全面审计（七专业）＋两项系统审计`)

  // ================= ④ 专项 =================
  const sp1 = addEntry(null, {
    name: '外委单位冬季运行保障专项审计', unit: 'WLBZ', type: 'SP', disciplines: ['GRH', 'CGO'], from: '2026-12', until: '2026-12',
    leader: LI_GZ, checklists: [...checklistsOf('GRH', 1, 4), ...checklistsOf('CGO', 1, 4)],
    background: '冬季除冰雪与低温运行期间，外委地面代理的保障能力与货邮运输安全专项检查（计划外新增）。',
  })
  submitSpecialEntry(db, ADMIN, sp1.entryId, stamp())
  reviewSpecialEntry(db, ADMIN, sp1.entryId, { decision: 'approve', comment: '同意立项，纳入 12 月执行。' }, stamp())
  const tSp1 = arrange(sp1.entryId, { leader: LI_GZ, members: [], owner: LI_GZ, start: '2026-12-07', end: '2026-12-11', dispatchCount: 2 })
  addEntry(null, {
    name: '南京分公司应急响应专项审计', unit: 'NJFGS', type: 'SP', disciplines: ['ORG'], from: '2027-01', until: '2027-01',
    leader: SHI, checklists: checklistsOf('ORG', 1, 10),
    background: '针对 2026 年 10 月应急演练暴露的问题，专项检查应急响应体系（草稿，待提交立项）。',
  })
  log('专项', `${sp1.code} 已批准并下发（任务 ${tSp1.code}）；南京分公司应急响应专项为草稿`)

  // ---------- 落库核对 ----------
  const count = (t: { id: unknown }) => (db.select({ id: t.id }).from(t as never) as { all: () => unknown[] }).all().length
  const driver = (db as unknown as { $client: { pragma(source: string, options?: { simple?: boolean }): unknown } }).$client
  const integrity = driver.pragma('integrity_check', { simple: true })
  const fk = (driver.pragma('foreign_key_check') as unknown[]).length
  expect(integrity === 'ok' && fk === 0, `完整性检查未通过：${String(integrity)}，外键违例 ${fk} 条`)
  driver.pragma('wal_checkpoint(TRUNCATE)')
  log('落库核对', `计划批次 ${count(auditPlanBatch)}、计划条目 ${count(auditPlanEntry)}、计划变更 ${count(planChange)}、任务 ${count(auditTask)}、`
    + `执行实例 ${count(checklistExecution)}、问题 ${count(issue)}；完整性通过、外键零违例`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(`[${mode}] 计划演示数据失败：`, error instanceof Error ? error.message : error)
  process.exit(1)
})
