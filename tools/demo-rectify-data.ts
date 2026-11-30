// 整改闭环演示数据充实（2026-11-30，用户指示「对整改闭环模块按同样要求检查与优化，确保流程可以走通」）：
// 在计划演示数据（tools/demo-plan-data.ts）之上，按需求第 10 章（ISSUE/CONFIRM/RISK/RCA/OBS/ACTION/VERIFY/ARCH）
// 把整改闭环十个页签都需要看到的状态补齐——业务数据一律经服务层、按真实流程走，不直接写业务表：
//   ① 被审计单位演示账号：每个部门三个（质量接口人、部门负责人＝被审计单位授权签认人员；整改责任人），
//      姓名一律带「（演示）」，档案标 seedKind=demo_unit——不代表真实人员（账号与角色绑定是种子类数据，
//      没有对应的业务服务，按种子同法直接写 app_user／user_role，已有账号不动）；
//   ② 机务工程部维修质量专项审计（10 月实施）：五个问题——整改中且已逾期（签认前人工调整风险、延期待审批）、
//      待验证、验证一次不通过后补充材料再验证通过关闭归档、观察项升级为发现项、观察项不整改关闭归档；
//   ③ 保卫部航空安保管理专项审计（11 月实施）：五个问题——确认单待核对、确认单被退回、根因待审批、
//      根因分析填报中、观察项根因已批准待处置。
// 时间：两项专项按实施月份回填（同一对象的各步按先后），因此 10 月那批的期限已过、能在整改预警里看到逾期升级。
//
// 运行（仓库根目录，须先跑过 tools/init-standard-library.ts 与 tools/demo-plan-data.ts）：
//   npx tsx tools/demo-rectify-data.ts
//   DATABASE_URL 与 UPLOAD_DIR 必须显式给出：同属演练（data/test- 前缀）或同属真实（./data/audit.db 与 ./data/uploads，
//   且另设 DEMO_ALLOW_REAL_DATA=1——须经用户确认）。已有「机务工程部维修质量专项审计」即拒绝，不重复造数。
import { existsSync } from 'node:fs'
import { and, asc, eq, inArray, like } from 'drizzle-orm'
import { useDb } from '../server/db'
import {
  appUser, assessment, auditPlanEntry, checklist, checklistExecution, issue, organization, planChecklist, role, userRole,
} from '../server/db/schema'
import { saveAssessment } from '../server/utils/execution-service'
import { reviewSpecialEntry, setPlanChecklists, submitSpecialEntry, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { review, submit } from '../server/utils/submission-service'
import {
  adjustRisk, checkConfirmation, createConfirmation, signConfirmation, submitConfirmation, updateContent,
} from '../server/utils/confirmation-service'
import { approveRootCause, getRootCauseView, returnRootCause, saveAnalysis, submitRootCause } from '../server/utils/root-cause-service'
import { createAction, getActionView, transitionAction, uploadActionEvidence } from '../server/utils/action-service'
import { conclude, getVerificationView, submitMaterials } from '../server/utils/verification-service'
import { request as requestExtension } from '../server/utils/extension-service'
import { disposeObservation } from '../server/utils/closure-service'

// ---------- 运行保护（与 demo-plan-data、init-standard-library 同一套） ----------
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

// ---------- 业务时钟：按北京时间回填 ----------
// 两项专项在时间上交错（机务的验证与延期发生在保卫专项实施期间），所以时钟按每一步给定的时间设置，
// 同一业务对象的各步按时间先后调用；同一时段并排办的几件事各自从该时刻起每次取值后进 1 分钟。
let clock = 0
/** 把时钟拨到某个北京时间（年-月-日 时:分） */
function at(chinaDateTime: string) {
  const ms = Date.parse(`${chinaDateTime.replace(' ', 'T')}:00+08:00`)
  expect(!Number.isNaN(ms), `时间格式不对：${chinaDateTime}`)
  clock = ms
}
const tick = () => {
  const value = new Date(clock).toISOString()
  clock += 60_000
  return value
}

type Actor = { id: number; account: string; displayName: string | null }
const userOf = (account: string): Actor => {
  const row = db.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName, status: appUser.status })
    .from(appUser).where(eq(appUser.account, account)).limit(1).all()[0]
  expect(row && row.status === 'active', `账号 ${account} 不存在或不在用`)
  return { id: row.id, account: row.account, displayName: row.displayName }
}
const unitOf = (code: string) => {
  const row = db.select({ id: organization.id, name: organization.name, code: organization.code }).from(organization)
    .where(eq(organization.code, code)).limit(1).all()[0]
  expect(row, `组织 ${code} 不存在`)
  return row
}
const checklistByCode = (code: string): number => {
  const row = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()[0]
  expect(row, `标准检查单 ${code} 不存在——先跑 tools/init-standard-library.ts`)
  return row.id
}

// ---------- ① 被审计单位演示账号 ----------
const UNIT_ROLES = [
  { suffix: 'jkr', title: '质量接口人', label: '接口人', role: 'unit_signer' },
  { suffix: 'ld', title: '部门负责人', label: '负责人', role: 'unit_signer' },
  { suffix: 'zg', title: '整改责任人', label: '整改责任人', role: 'rectifier' },
] as const

function ensureUnitAccounts(adminId: number, now: string): number {
  const roleIds = new Map(db.select({ id: role.id, code: role.code }).from(role).all().map((r) => [r.code, r.id]))
  const units = db.select().from(organization).where(and(eq(organization.status, 'active'))).all()
    .filter((o) => o.parentId !== null)
  let created = 0
  db.transaction((tx) => {
    for (const unit of units) {
      for (const r of UNIT_ROLES) {
        const account = `${unit.code.toLowerCase()}_${r.suffix}`
        const existing = tx.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()[0]
        if (existing) continue
        const user = tx.insert(appUser).values({
          organizationId: unit.id, account, displayName: `${unit.name}${r.label}（演示）`, jobTitle: r.title,
          profileJson: JSON.stringify({ seedKind: 'demo_unit', note: '演示用被审计单位账号，不代表真实人员' }),
          status: 'active', createdAt: now, updatedAt: now,
        }).returning({ id: appUser.id }).get()
        const roleId = roleIds.get(r.role)
        expect(roleId !== undefined, `角色 ${r.role} 不存在——先跑种子`)
        tx.insert(userRole).values({
          userId: user!.id, roleId, scopeMode: 'all', organizationId: null, validFrom: '2026-01-01', validUntil: null,
          status: 'active', grantedBy: adminId, grantedAt: now,
        }).run()
        created += 1
      }
    }
  })
  return created
}
const unitPeople = (code: string) => {
  const c = code.toLowerCase()
  return { jkr: userOf(`${c}_jkr`), ld: userOf(`${c}_ld`), zg: userOf(`${c}_zg`) }
}

// ---------- 专项审计：立项 → 排期 → 下发 → 填写（指定问题项）→ 提交 → 组长复核通过 ----------
interface FindingSpec {
  /** 找第几条某性质的条款：nature＝S（强制标准，派生发现项）/RP（建议措施，派生观察项）；nth 从 0 起 */
  checklist: string; nature: 'S' | 'RP'; nth: number
  fact: string; comment: string; severity: number; likelihood: number
}
interface FoundIssue { key: string; issueId: number; number: string }

function runSpecialAudit(spec: {
  name: string; unit: string; discipline: string; month: string; checklists: string[]; auditor: Actor; responsible: Actor
  plannedAt: string; dispatchAt: string; start: string; end: string; assessedOn: string; fillAt: string; submitAt: string
  background: string; refs: string[]; actions: string[]; findings: Record<string, FindingSpec>
}): FoundIssue[] {
  const ADMIN = userOf('admin')
  const unit = unitOf(spec.unit)
  at(spec.plannedAt)
  const entry = upsertEntry(db, ADMIN, {
    sourceType: 'special', batchId: null, name: spec.name, auditedUnitId: unit.id, auditType: 'SP',
    disciplineCodes: [spec.discipline], plannedMonthFrom: spec.month, plannedMonthUntil: spec.month,
    proposedLeaderId: spec.auditor.id, background: spec.background,
  }, tick())
  setPlanChecklists(db, ADMIN, entry.entryId, spec.checklists.map((code) => ({ checklistId: checklistByCode(code) })), tick())
  submitSpecialEntry(db, ADMIN, entry.entryId, tick())
  reviewSpecialEntry(db, ADMIN, entry.entryId, { decision: 'approve', comment: '同意立项。' }, tick())

  at(spec.dispatchAt)
  const task = ensureTask(db, ADMIN, entry.entryId, tick())
  setMembers(db, ADMIN, task.taskId, [spec.auditor.id], tick())
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(and(eq(planChecklist.planEntryId, entry.entryId), eq(planChecklist.status, 'active'))).orderBy(asc(planChecklist.id)).all()
  const dates: Record<string, string> = Object.fromEntries(rows.map((r) => [String(r.id), spec.start]))
  updateSchedule(db, ADMIN, task.taskId, { startDate: spec.start, endDate: spec.end, leaderId: spec.auditor.id, dates }, tick())
  for (const r of rows) assignOwner(db, ADMIN, task.taskId, r.id, spec.auditor.id, tick())
  const outcome = dispatch(db, ADMIN, task.taskId, rows.map((r) => r.id), tick())
  expect(outcome.dispatchedCount === rows.length, `任务 ${task.code} 应下发 ${rows.length} 张，实际 ${outcome.dispatchedCount}`)

  // 填写：先定位每个问题落在哪条条款
  at(spec.fillAt)
  const executions = db.select().from(checklistExecution).where(inArray(checklistExecution.planChecklistId, rows.map((r) => r.id))).all()
  const findingByItem = new Map<string, { key: string; f: FindingSpec }>()
  for (const [key, f] of Object.entries(spec.findings)) {
    const ex = executions.find((e) => e.checklistId === checklistByCode(f.checklist))
    expect(ex, `任务里没有检查单 ${f.checklist}`)
    const items = db.select().from(assessment).where(and(eq(assessment.executionId, ex.id), eq(assessment.isActive, true)))
      .orderBy(asc(assessment.sortOrder)).all()
      .filter((a) => (JSON.parse(a.sourceSnapshotJson) as { nature?: string }).nature === f.nature)
    const item = items[f.nth]
    expect(item, `${f.checklist} 没有第 ${f.nth + 1} 条 ${f.nature} 性质的条款`)
    findingByItem.set(`${ex.id}|${item.itemKey}`, { key, f })
  }
  for (const ex of executions) {
    const items = db.select().from(assessment).where(and(eq(assessment.executionId, ex.id), eq(assessment.isActive, true)))
      .orderBy(asc(assessment.sortOrder)).all()
    for (const item of items) {
      const hit = findingByItem.get(`${ex.id}|${item.itemKey}`)
      saveAssessment(db, spec.auditor, ex.id, item.itemKey, {
        updatedRevision: item.updatedRevision, checklistVersionId: ex.checklistVersionId, assessedOn: spec.assessedOn,
        referenceDocuments: spec.refs, actions: spec.actions,
        ...(hit
          ? {
              conclusion: 'documented_only', comment: hit.f.comment,
              draftIssue: {
                fact: hit.f.fact, severity: hit.f.severity, likelihood: hit.f.likelihood,
                departmentId: unit.id, responsiblePersonId: spec.responsible.id,
              },
            }
          : { conclusion: 'documented_implemented' }),
      }, tick())
    }
  }
  at(spec.submitAt)
  for (const ex of executions) {
    submit(db, spec.auditor, ex.id, tick())
    review(db, spec.auditor, ex.id, { decision: 'approve', comment: '复核通过。' }, tick())
  }
  // 入账问题按评估行找回
  return [...findingByItem.entries()].map(([k, { key }]) => {
    const [exId, itemKey] = k.split('|') as [string, string]
    const a = db.select({ id: assessment.id }).from(assessment)
      .where(and(eq(assessment.executionId, Number(exId)), eq(assessment.itemKey, itemKey), eq(assessment.isActive, true))).limit(1).all()[0]!
    const row = db.select({ id: issue.id, number: issue.number, ledgerStatus: issue.ledgerStatus }).from(issue)
      .where(eq(issue.assessmentId, a.id)).limit(1).all()[0]
    expect(row && row.ledgerStatus === 'registered', `${key} 没有正式入账`)
    return { key, issueId: row.id, number: row.number }
  })
}

// ---------- 整改各环节的小流程 ----------
const evidence = (name: string, text: string) => ({ originalName: name, mediaType: 'text/plain', data: Buffer.from(text, 'utf8') })

function confirm(issueId: number, auditor: Actor, p: ReturnType<typeof unitPeople>, when: { prepare: string; check: string; sign: string }, opts: {
  stopAt?: 'checking' | 'returned'; risk?: { adjustedRiskLevel: number; adjustmentReason: string }
} = {}) {
  at(when.prepare)
  createConfirmation(db, auditor, issueId, tick())
  if (opts.risk) adjustRisk(db, auditor, issueId, opts.risk, tick())
  submitConfirmation(db, auditor, issueId, tick())
  if (opts.stopAt === 'checking') return
  at(when.check)
  if (opts.stopAt === 'returned') {
    checkConfirmation(db, p.jkr, issueId, { decision: 'return', comment: '事实描述请补充抽查样本的编号范围与时间段。' }, tick())
    return
  }
  checkConfirmation(db, p.jkr, issueId, { decision: 'pass' }, tick())
  at(when.sign)
  signConfirmation(db, p.ld, issueId, { comment: '情况属实，同意。' }, tick())
}

function rootAnalysis(issueId: number, p: ReturnType<typeof unitPeople>, when: { save: string; approve?: string }, content: {
  process: string; causes: string[]; returnFirst?: string
}, stop?: 'draft' | 'submitted') {
  at(when.save)
  const input = {
    method: 'five_why', analyst: `${p.zg.displayName}、相关班组负责人`, evidenceNote: '现场记录、交接单与人员访谈',
    process: content.process, causes: content.causes.map((description) => ({ description })),
  }
  saveAnalysis(db, p.zg, issueId, input, tick())
  if (stop === 'draft') return
  submitRootCause(db, p.zg, issueId, tick())
  if (stop === 'submitted') return
  at(when.approve!)
  if (content.returnFirst) {
    returnRootCause(db, p.ld, issueId, { comment: content.returnFirst }, tick())
    const view = saveAnalysis(db, p.zg, issueId, { ...input, process: `${content.process}（按审批意见补充：已核对近三个月同类记录。）` }, tick())
    expect(view.causes.length === content.causes.length, '根因条目数不对')
    submitRootCause(db, p.zg, issueId, tick())
  }
  approveRootCause(db, p.ld, issueId, { comment: '根因分析到位，同意。' }, tick())
}

/** 每条根因一项措施（第一条纠正、其余预防），全部执行完成并上传证据；返回措施标识 */
function actionsDone(issueId: number, p: ReturnType<typeof unitPeople>, when: string, descriptions: string[], finish = true): number[] {
  at(when)
  const ids: number[] = []
  createAction(db, p.zg, issueId, { rootCauseId: firstRootCauseId(issueId), actionType: 'corrective', description: descriptions[0] }, tick())
  for (const d of descriptions.slice(1)) {
    createAction(db, p.zg, issueId, { rootCauseId: lastRootCauseId(issueId), actionType: 'preventive', description: d }, tick())
  }
  const actionIds = actionIdsOf(issueId)
  for (const id of actionIds) {
    transitionAction(db, p.zg, id, { to: 'in_progress', executionNote: '已组织实施。' }, tick())
    uploadActionEvidence(db, p.zg, id, evidence(`措施${id}-执行记录.txt`, '执行记录（演示）：整改执行的签字记录与照片清单。'), tick())
    if (finish) transitionAction(db, p.zg, id, { to: 'completed', executionNote: '已完成并留存记录，见执行证据。' }, tick())
    ids.push(id)
  }
  return ids
}
const firstRootCauseId = (issueId: number) => rootCauseIdsOf(issueId)[0]!
const lastRootCauseId = (issueId: number) => rootCauseIdsOf(issueId).at(-1)!
function rootCauseIdsOf(issueId: number): number[] {
  // 根因条目按排序取（服务视图里的 id 即 root_cause 行标识）
  return getRootCauseView(db, issueId).causes.map((c) => c.id)
}
function actionIdsOf(issueId: number): number[] {
  return getActionView(db, issueId).groups.flatMap((g) => g.actions.map((a) => a.id))
}

function verify(issueId: number, auditor: Actor, conclusion: 'pass' | 'fail', comment: string) {
  const view = getVerificationView(db, issueId)
  const current = view.records.at(-1)
  expect(view.verification && current, '没有待验证记录')
  conclude(db, auditor, view.verification.id, current.attemptNo, { method: 'document', conclusion, comment }, tick())
}

async function main() {
  const existing = db.select({ id: auditPlanEntry.id }).from(auditPlanEntry).where(like(auditPlanEntry.name, '机务工程部维修质量专项审计%')).all()
  expect(existing.length === 0, '已有「机务工程部维修质量专项审计」——本脚本只跑一次，不重复造数')
  const ADMIN = userOf('admin')

  at('2026-10-09 09:00')
  const created = ensureUnitAccounts(ADMIN.id, tick())
  log('被审计单位账号', `新建 ${created} 个演示账号（每个部门：接口人、负责人＝被审计单位授权签认人员；整改责任人）`)

  const WANG_LU = userOf('wanglu'); const GUO_HUA = userOf('guohua')
  const JW = unitPeople('JWGC'); const BW = unitPeople('BWB')

  // ================= ② 机务工程部维修质量专项审计（10 月） =================
  const jw = Object.fromEntries(runSpecialAudit({
    name: '机务工程部维修质量专项审计', unit: 'JWGC', discipline: 'MNT', month: '2026-10',
    checklists: ['MNT 1.11', 'MNT 1.12'], auditor: WANG_LU, responsible: JW.zg,
    plannedAt: '2026-10-09 10:00', dispatchAt: '2026-10-12 09:00', start: '2026-10-19', end: '2026-10-23',
    assessedOn: '2026-10-20', fillAt: '2026-10-20 15:00', submitAt: '2026-10-23 16:00',
    background: '针对三季度维修差错趋势上升，专项检查维修记录管理与质量监督。',
    refs: ['《维修工程管理手册》第 2 章', '《质量监督程序》QP-07'], actions: ['抽查 2026 年三季度工卡与放行记录', '访谈质量监督员'],
    findings: {
      overdue: {
        checklist: 'MNT 1.11', nature: 'S', nth: 1, severity: 3, likelihood: 3, comment: '抽查发现。',
        fact: '抽查 9 月 A 检工卡 20 份，4 份必检项目缺少检验员复核签字，放行前未发现。',
      },
      waiting: {
        checklist: 'MNT 1.11', nature: 'S', nth: 3, severity: 2, likelihood: 3, comment: '抽查发现。',
        fact: '维修记录保存清单未包含 2026 年新增的发动机孔探报告，部分孔探报告由班组自行保存。',
      },
      closed: {
        checklist: 'MNT 1.12', nature: 'S', nth: 0, severity: 2, likelihood: 2, comment: '抽查发现。',
        fact: '工具借还登记表 9 月有 3 天缺少归还核对签字，工具室未执行每日清点。',
      },
      upgraded: {
        checklist: 'MNT 1.11', nature: 'RP', nth: 0, severity: 2, likelihood: 3, comment: '建议措施未落实。',
        fact: '质量监督员年度培训计划未纳入人为因素专题，与建议措施要求不一致。',
      },
      obsClosed: {
        checklist: 'MNT 1.12', nature: 'RP', nth: 0, severity: 1, likelihood: 2, comment: '建议措施未落实。',
        fact: '维修质量趋势分析报告未单列外委维修单位的数据。',
      },
    },
  }).map((f) => [f.key, f]))
  log('机务专项', `已实施并复核通过，入账 ${Object.keys(jw).length} 个问题：${Object.values(jw).map((f) => f.number).join('、')}`)

  const W = { prepare: '2026-10-26 10:00', check: '2026-10-27 10:00', sign: '2026-10-28 10:00' }
  confirm(jw.overdue!.issueId, WANG_LU, JW, W, {
    risk: { adjustedRiskLevel: 3, adjustmentReason: '涉及放行前必检项目，缺签字可能导致不合格部件放行，人工上调一级。' },
  })
  for (const k of ['waiting', 'closed', 'upgraded', 'obsClosed'] as const) confirm(jw[k]!.issueId, WANG_LU, JW, {
    prepare: '2026-10-28 11:00', check: '2026-10-28 14:00', sign: '2026-10-28 16:00',
  })
  const RCA = { save: '2026-10-30 10:00', approve: '2026-11-02 10:00' }
  rootAnalysis(jw.overdue!.issueId, JW, RCA, {
    process: '为什么缺复核签字？——检验员同时负责两个机位；为什么同时负责？——夜班排班人数不足；为什么放行前没发现？——放行检查单未列复核签字项。',
    causes: ['夜班检验员排班不足，一人负责两个机位', '放行检查单未包含必检项目复核签字核对'],
    returnFirst: '第一条根因请补充排班数据。',
  })
  rootAnalysis(jw.waiting!.issueId, JW, { save: '2026-11-02 11:00', approve: '2026-11-02 16:00' }, {
    process: '为什么孔探报告未纳入？——保存清单 2024 年后未修订；为什么未修订？——新增项目没有触发清单评审的机制。',
    causes: ['维修记录保存清单缺少定期评审机制'],
  })
  rootAnalysis(jw.closed!.issueId, JW, { save: '2026-11-03 09:00', approve: '2026-11-03 11:00' }, {
    process: '为什么缺签字？——工具室交班时间与夜班收工重叠；为什么没清点？——清点职责未写入岗位说明。',
    causes: ['工具室每日清点职责未写入岗位说明'],
  })
  for (const k of ['upgraded', 'obsClosed'] as const) rootAnalysis(jw[k]!.issueId, JW, { save: '2026-11-03 13:00', approve: '2026-11-03 15:00' }, {
    process: '对照建议措施逐项核对：培训与分析内容按上一版制度编制，未跟进修订。', causes: ['制度修订后配套计划与报告模板未同步更新'],
  })

  // 观察项处置：一项升级为发现项（OBS-02），一项不整改关闭归档（OBS-01）
  at('2026-11-04 08:30')
  disposeObservation(db, ADMIN, jw.upgraded!.issueId, { decision: 'upgrade', reason: '人为因素培训缺失已在两次审计中出现，升级为发现项完整整改。' }, tick())
  disposeObservation(db, ADMIN, jw.obsClosed!.issueId, { decision: 'no_action', reason: '外委维修量占比低于 3%，现有报告已能覆盖风险，不执行纠正措施，关闭归档。' }, tick())

  // 措施与执行
  actionsDone(jw.overdue!.issueId, JW, '2026-11-04 09:00', ['对 9 月缺签字的 4 份工卡逐项复核并补签', '调整夜班检验员排班，并在放行检查单增加复核签字核对项'], false)
  actionsDone(jw.waiting!.issueId, JW, '2026-11-04 10:00', ['补录孔探报告至维修记录保存清单并集中归档', '建立保存清单年度评审机制'])
  actionsDone(jw.closed!.issueId, JW, '2026-11-04 11:00', ['补齐 9 月工具借还核对记录', '岗位说明增加每日清点职责并培训'])
  actionsDone(jw.upgraded!.issueId, JW, '2026-11-05 09:00', ['2027 年质量监督员培训计划增加人为因素专题'], false)

  // 验证：待验证一项；一项先不通过再通过（关闭归档）
  at('2026-11-06 10:00')
  submitMaterials(db, JW.zg, jw.closed!.issueId, tick())
  at('2026-11-09 10:00')
  verify(jw.closed!.issueId, WANG_LU, 'fail', '岗位说明已修订，但未见培训签到记录，请补充。')
  at('2026-11-16 10:00')
  uploadActionEvidence(db, JW.zg, actionIdsOf(jw.closed!.issueId).at(-1)!, evidence('工具室清点职责培训签到表.txt', '培训签到表（演示）：11 月 13 日，工具室 6 人参加。'), tick())
  submitMaterials(db, JW.zg, jw.closed!.issueId, tick())
  at('2026-11-18 10:00')
  verify(jw.closed!.issueId, WANG_LU, 'pass', '培训签到记录齐全，抽查 11 月 16—17 日清点记录完整，同意关闭。')
  at('2026-11-20 10:00')
  submitMaterials(db, JW.zg, jw.waiting!.issueId, tick())

  // 逾期问题申请延期（待负责人审批——ACTION-04：审批前不替换原期限）
  at('2026-11-25 10:00')
  requestExtension(db, JW.zg, jw.overdue!.issueId, { requestedDueOn: '2026-12-31', reason: '放行检查单修订需报局方备案，预计 12 月下旬完成。' }, tick())
  log('机务专项', '整改中且逾期（延期待审批）、待验证、验证一次不通过后关闭、观察项升级、观察项不整改关闭各一')

  // ================= ③ 保卫部航空安保管理专项审计（11 月） =================
  const bw = Object.fromEntries(runSpecialAudit({
    name: '保卫部航空安保管理专项审计', unit: 'BWB', discipline: 'SEC', month: '2026-11',
    checklists: ['SEC 1.10', 'SEC 1.11'], auditor: GUO_HUA, responsible: BW.zg,
    plannedAt: '2026-11-09 09:00', dispatchAt: '2026-11-12 09:00', start: '2026-11-16', end: '2026-11-20',
    assessedOn: '2026-11-17', fillAt: '2026-11-17 15:00', submitAt: '2026-11-20 16:00',
    background: '冬航季开始前，专项检查航空安保培训、证件管理与安保检查记录。',
    refs: ['《航空安保方案》第 4 章', '《安保培训大纲》'], actions: ['抽查安保培训记录', '核对证件发放台账'],
    findings: {
      checking: {
        checklist: 'SEC 1.10', nature: 'S', nth: 0, severity: 3, likelihood: 2, comment: '抽查发现。',
        fact: '抽查 10 月新入职安检员 8 人，2 人复训记录缺少考核成绩。',
      },
      returned: {
        checklist: 'SEC 1.10', nature: 'S', nth: 2, severity: 2, likelihood: 2, comment: '抽查发现。',
        fact: '控制区通行证回收台账有 1 张离职人员证件未注销。',
      },
      rootSubmitted: {
        checklist: 'SEC 1.10', nature: 'S', nth: 4, severity: 4, likelihood: 4, comment: '抽查发现。',
        fact: '安保检查发现的问题未按要求开展复查跟踪，10 月 3 项问题无复查记录。',
      },
      rootDraft: {
        checklist: 'SEC 1.11', nature: 'S', nth: 0, severity: 2, likelihood: 3, comment: '抽查发现。',
        fact: '安保设备月度测试记录 10 月缺 2 台 X 光机的测试结果。',
      },
      obsPending: {
        checklist: 'SEC 1.11', nature: 'RP', nth: 0, severity: 1, likelihood: 2, comment: '建议措施未落实。',
        fact: '安保意识宣传材料未覆盖外委保洁人员。',
      },
    },
  }).map((f) => [f.key, f]))
  log('保卫专项', `已实施并复核通过，入账 ${Object.keys(bw).length} 个问题：${Object.values(bw).map((f) => f.number).join('、')}`)

  confirm(bw.checking!.issueId, GUO_HUA, BW, { prepare: '2026-11-23 10:00', check: '', sign: '' }, { stopAt: 'checking' })
  confirm(bw.returned!.issueId, GUO_HUA, BW, { prepare: '2026-11-23 11:00', check: '2026-11-24 09:00', sign: '' }, { stopAt: 'returned' })
  // 退回后编制人做了一次受控补充（内容版本加一、留事件快照）但还没重提——停在「已退回」给演示
  updateContent(db, GUO_HUA, bw.returned!.issueId, { fact: '控制区通行证回收台账有 1 张离职人员证件未注销（抽查 10 月离职 5 人）。' }, tick())
  for (const k of ['rootSubmitted', 'rootDraft', 'obsPending'] as const) confirm(bw[k]!.issueId, GUO_HUA, BW, {
    prepare: '2026-11-24 10:00', check: '2026-11-24 14:00', sign: '2026-11-24 16:00',
  })
  rootAnalysis(bw.rootSubmitted!.issueId, BW, { save: '2026-11-26 10:00' }, {
    process: '为什么没有复查？——问题整改由各班组自行跟踪；为什么没人汇总？——保卫部未指定复查责任岗位。',
    causes: ['安保检查问题复查职责未明确到岗位', '问题跟踪台账未设复查期限提醒'],
  }, 'submitted')
  rootAnalysis(bw.rootDraft!.issueId, BW, { save: '2026-11-27 10:00' }, {
    process: '初步分析：设备测试由厂家驻场工程师执行，记录交接环节缺失（分析进行中）。',
    causes: ['设备测试记录交接流程缺失'],
  }, 'draft')
  rootAnalysis(bw.obsPending!.issueId, BW, { save: '2026-11-27 14:00', approve: '2026-11-28 10:00' }, {
    process: '宣传计划只按在编员工编制，未把外委人员纳入对象。', causes: ['安保宣传对象未包含外委人员'],
  })
  log('保卫专项', '确认单待核对、确认单被退回、根因待审批、根因填报中、观察项待处置各一')

  // ---------- 落库核对 ----------
  const driver = (db as unknown as { $client: { pragma(source: string, options?: { simple?: boolean }): unknown } }).$client
  const integrity = driver.pragma('integrity_check', { simple: true })
  const fk = (driver.pragma('foreign_key_check') as unknown[]).length
  expect(integrity === 'ok' && fk === 0, `完整性检查未通过：${String(integrity)}，外键违例 ${fk} 条`)
  driver.pragma('wal_checkpoint(TRUNCATE)')
  const states = db.select({ number: issue.number, status: issue.status, category: issue.category }).from(issue)
    .where(eq(issue.ledgerStatus, 'registered')).all()
  log('落库核对', `在账问题 ${states.length} 个：${states.map((s) => `${s.number}（${s.status}）`).join('、')}；完整性通过、外键零违例`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(`[${mode}] 整改演示数据失败：`, error instanceof Error ? error.message : error)
  process.exit(1)
})
