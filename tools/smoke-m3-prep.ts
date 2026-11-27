// 冒烟前置数据脚本（M3（里程碑 3，整改闭环）工单 01「不符合项台账」、工单 02「现场问题确认单」、
// 工单 03「期限计算与延期」、工单 04「根因分析与观察项处置」与工单 05「措施与执行」无头冒烟专用；不进测试基线）：
// 向专属隔离库写入「发布分册→标准检查单→批次审批发布→任务/成员/负责人→下发→填写→提交入账」的链条数据，
// 产出两条已入账问题（第一条的源评估结论已翻转——台账差异标记用；第二条保持待确认——受控撤销用）。
// 工单 02 起加参数 --with-confirmation：再产出第三条已入账问题，并把它的确认单在脚本里走到签认生效
//（编制→受控补充→上传附件→提交核对→核对退回→补充重提→核对通过→签认生效；问题转 root_analysis（根因分析），
// 生效事务同刻落期限三列与计算依据快照——工单 03 已接入），供台账页「确认单」区块与状态翻转展示用。
// 工单 03 起加参数 --with-extension（隐含 --with-confirmation）：对第三条问题再走一次「申请延期→单位领导批准」，
// 产出带期限与一次已批准延期的问题，供整改办理页的期限区块（对照快照工作日清单核对届满日）与延期历史展示用。
// 工单 04 起加参数 --with-root-cause（隐含 --with-confirmation）：计划条目追加 ORG（组织）2.2（两个 RP（建议措施）项），
// 第三条（发现项）走「保存根因分析→提交审批→单位领导批准」（根因已批准的发现项——整改办理页根因区块展示用）；
// 另产出两条观察项问题（第四、五条）各走完确认单生效与根因批准，供观察项处置探针（voluntary_action 与
// no_action 两路——处置动作本身留给冒烟探针经接口打）。
// 工单 05 起加参数 --with-actions（隐含 --with-root-cause）：第三条（根因已批准的发现项）挂纠正＋预防措施各一，
// 纠正措施走到 completed（已完成）带执行说明与一条证据（问题联动转 rectifying（整改中）——首条执行中的联动），
// 预防措施留在 planned（待执行），供整改办理页措施区块与前提校验缺项提示（缺未完成项）展示用。
// 工单 06 起加参数 --with-verification（隐含 --with-actions）：第三条问题的全部措施补齐（预防措施也走到
// completed（已完成）带执行说明与证据）→ 提交验证材料（首提建验证单与第 1 条记录、VR（整改验证单）编号、
// 验证单与问题转 awaiting_verification（待验证））→ 上传一件另附材料 → 原发现审计员（史国向）办第一次验证
// 不通过（文件审核、意见必填）——问题回 rectifying（整改中）、验证单退回、当次记录与材料冻结（只读）。
// 再提→通过→关闭归档的链路留给冒烟探针经接口打（冻结展示、再提、通过、关闭归档四步走真实 HTTP（超文本传输协议））。
// 工单 07 起加参数 --with-alerts（隐含 --with-confirmation）：把第一、二条问题的期限列直改到预警档位——
// 第一条（差异标记用）＝今天−3 天（逾期升级 3 日档）、第二条（受控撤销用）＝今天＋2 天（临期 2 日档），
// 供预警页分级渲染、档位色、催办全链与通知行落库核对。直改 due_on 是冒烟数据准备：期限落值链路
// （确认生效事务）在工单 03 已测，真实链路算出的期限都在未来十来天、够不到预警窗；「今天」取运行当日，
// 档位随种子演示阈值（临期 [2,5]、升级 [3,7]）。
// 工单 08 起加参数 --with-sms（隐含 --with-root-cause）：对第三条问题（已生效确认单）首推 SMS（安全管理体系）
// 模拟推送一次（成功回执、外部编号落集成行——台账详情抽屉「SMS（安全管理体系）推送」区块渲染用）；对第四条
// 问题（观察项、确认单已生效）用演示失败开关推一次（集成行失败态——「失败后重试」留给冒烟探针经接口打，
// 探针需在关闭开关的服务上打重试）；第五条问题（观察项、确认单已生效）不推——「首推」留给冒烟探针经接口打。
// 演示失败开关只影响模拟端点回执，不改问题任何字段（本系统主控）。
// 运行：npx tsx tools/smoke-m3-prep.ts [--with-confirmation] [--with-extension] [--with-root-cause] [--with-actions] [--with-verification] [--with-alerts] [--with-sms]
//（连库经 DATABASE_URL 显式指向专属库 data/test-m3-smoke.db；存档目录同查 UPLOAD_DIR——两个环境变量都显式
// 指向 data/test- 前缀，写法照 tools/smoke-m2-prep.ts）
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { asc, eq, inArray } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, auditPlanEntry, checklist, checklistExecution, correctiveAction, issue, organization, planChecklist, rootCause,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { saveAssessment } from '../server/utils/execution-service'
import { submit } from '../server/utils/submission-service'
import {
  checkConfirmation, createConfirmation, signConfirmation, submitConfirmation, updateContent,
  uploadConfirmationAttachment,
} from '../server/utils/confirmation-service'
import { approve, request } from '../server/utils/extension-service'
import {
  approveRootCause, saveAnalysis, submitRootCause,
} from '../server/utils/root-cause-service'
import {
  createAction, transitionAction, uploadActionEvidence,
} from '../server/utils/action-service'
import {
  conclude, submitMaterials, uploadMaterial,
} from '../server/utils/verification-service'
import { pushSms } from '../server/utils/sms-integration-service'
import { chinaDateOf } from '../shared/utils/china-date'

const WITH_SMS = process.argv.includes('--with-sms')
const WITH_VERIFICATION = process.argv.includes('--with-verification')
const WITH_ACTIONS = process.argv.includes('--with-actions') || WITH_VERIFICATION
const WITH_ROOT_CAUSE = process.argv.includes('--with-root-cause') || WITH_ACTIONS || WITH_SMS
const WITH_ALERTS = process.argv.includes('--with-alerts')
const WITH_CONFIRMATION = process.argv.includes('--with-confirmation') || process.argv.includes('--with-extension') || WITH_ROOT_CAUSE || WITH_ALERTS

const dbUrl = process.env.DATABASE_URL
if (!dbUrl || !dbUrl.startsWith('data/test-')) {
  console.error('拒绝运行：DATABASE_URL 必须显式指向 data/test- 前缀的专属隔离库')
  process.exit(2)
}
// 存档目录同查（2026-11-26 险情后补：只查 DATABASE_URL 不够——importDocx 的存档根取 UPLOAD_DIR，
// 缺省时落到真实存档 data/uploads；冒烟/预置工具必须两个环境变量都显式指向 data/test- 前缀）
const uploadDir = process.env.UPLOAD_DIR
if (!uploadDir || !uploadDir.startsWith('data/test-')) {
  console.error('拒绝运行：UPLOAD_DIR 必须显式指向 data/test- 前缀的专属存档目录（不设会落到真实存档 data/uploads）')
  process.exit(2)
}
const db = useDb(dbUrl)
migrate(db, { migrationsFolder: join(process.cwd(), 'server/db/migrations') })
seed(db, '2026-11-25T00:00:00.000Z')

const userIdOf = (account: string) => {
  const row = db.select({ id: appUser.id, displayName: appUser.displayName }).from(appUser)
    .where(eq(appUser.account, account)).limit(1).all()[0]
  if (!row) throw new Error(`账号 ${account} 不存在`)
  return row
}
const admin = userIdOf('admin')
const ACTOR = { id: admin.id, account: 'admin', displayName: admin.displayName }
const shi = userIdOf('shiguoxiang')
const SHI = { id: shi.id, account: 'shiguoxiang', displayName: shi.displayName }
const NOW = '2026-11-26T08:00:00.000Z'

async function main() {
  const docx = readFileSync(join(process.cwd(), 'materials/standards/ism-ed18-checklist/ism-org-en.docx'))
  const out = await importDocx('ism-org-en.docx', docx, ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: admin.id })
  publishStandardBatch(out.batchId!, {})
  syncStandardChecklists(db, ACTOR, NOW)

  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（台账冒烟）' }, NOW).batchId
  const orgRow = db.select({ id: organization.id }).from(organization).where(eq(organization.code, 'NJFGS')).limit(1).all()[0]
  if (!orgRow) throw new Error('组织 NJFGS 不存在')
  const e1 = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（台账冒烟）', auditedUnitId: orgRow.id,
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  const checklistIdOf = (code: string) => {
    const row = db.select({ id: checklist.id }).from(checklist).where(eq(checklist.code, code)).limit(1).all()[0]
    if (!row) throw new Error(`检查单 ${code} 不存在`)
    return row.id
  }
  setPlanChecklists(db, ACTOR, e1, WITH_ROOT_CAUSE
    ? [{ checklistId: checklistIdOf('ORG 1.1') }, { checklistId: checklistIdOf('ORG 2.2') }] // 2.2＝两个 S（强制标准）＋两个 RP（建议措施）项——RP（建议措施）项入账即观察项
    : [{ checklistId: checklistIdOf('ORG 1.1') }], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)

  const taskId = ensureTask(db, ACTOR, e1, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id], NOW)
  const rows = db.select({ id: planChecklist.id }).from(planChecklist)
    .where(eq(planChecklist.planEntryId, e1)).orderBy(asc(planChecklist.id)).all()
  const scheduleDates: Record<string, string> = {}
  for (const row of rows) scheduleDates[String(row.id)] = '2027-11-20'
  updateSchedule(db, ACTOR, taskId, { leaderId: SHI.id, dates: scheduleDates }, NOW)
  for (const row of rows) assignOwner(db, ACTOR, taskId, row.id, SHI.id, NOW)
  const outcome = dispatch(db, ACTOR, taskId, rows.map((r) => r.id), NOW)

  // 填写并提交：第一张检查单（ORG（组织）1.1）前两或三个检查项定为不符合（草稿资料齐全），其余符合；
  // 第二张检查单（ORG（组织）2.2——仅 --with-root-cause 时在计划里）按来源性质定问题（RP（建议措施）项＝观察项）
  const problemCount = WITH_CONFIRMATION ? 3 : 2
  const registeredNumbers: string[] = []
  for (const [rowIndex, row] of rows.entries()) {
    const [execution] = db.select().from(checklistExecution).where(eq(checklistExecution.planChecklistId, row.id)).limit(1).all()
    if (!execution) throw new Error('没有实例')
    const items = db.select().from(assessment).where(eq(assessment.executionId, execution.id)).orderBy(asc(assessment.sortOrder)).all()
    for (const [index, item] of items.entries()) {
      const isProblem = rowIndex === 0 ? index < problemCount : isRpItem(item)
      saveAssessment(db, SHI, execution.id, item.itemKey, {
        updatedRevision: item.updatedRevision,
        checklistVersionId: execution.checklistVersionId,
        conclusion: isProblem ? 'documented_only' : 'documented_implemented',
        assessedOn: '2027-11-20',
        ...(isProblem
          ? { draftIssue: { fact: `冒烟用不符合事实（第 ${index + 1} 项）：手册已更新但现场作业指导书未同步。`, severity: index === 0 ? 2 : 4, likelihood: index === 0 ? 3 : 5, departmentId: orgRow.id, responsiblePersonId: SHI.id } }
          : {}),
      }, NOW)
    }
    const submitted = submit(db, SHI, execution.id, NOW)
    const expected = rowIndex === 0 ? problemCount : 2
    if (submitted.registeredIssues.length !== expected) throw new Error(`入账问题数不对：${submitted.registeredIssues.length}（期望 ${expected}）`)
    registeredNumbers.push(...submitted.registeredIssues.map((r) => r.number))
  }

  // 第一条的源评估结论翻转为符合（直改评估行构造 M2（里程碑 2，计划与执行）D21 场景）——台账差异标记用
  const first = db.select().from(issue).where(eq(issue.number, registeredNumbers[0]!)).limit(1).all()[0]!
  db.update(assessment).set({ conclusion: 'documented_implemented' }).where(eq(assessment.id, first.assessmentId)).run()

  // --with-alerts（工单 07 冒烟）：第一、二条问题的期限列直改到预警档位（直改是冒烟数据准备——真实链路
  // 算出的期限都在未来十来天、够不到预警窗；「今天」取运行当日，档位随种子演示阈值临期 [2,5]、升级 [3,7]）：
  // 第一条＝今天−3 天（逾期升级 3 日档——双收件人口径可核）、第二条＝今天＋2 天（临期 2 日档）
  if (WITH_ALERTS) {
    const today = chinaDateOf(new Date().toISOString())
    const shiftDays = (date: string, days: number) =>
      new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    db.update(issue).set({ dueOn: shiftDays(today, -3) }).where(eq(issue.id, first.id)).run()
    const second = db.select().from(issue).where(eq(issue.number, registeredNumbers[1]!)).limit(1).all()[0]!
    db.update(issue).set({ dueOn: shiftDays(today, 2) }).where(eq(issue.id, second.id)).run()
    console.log(`  预警临期用（今天＋2 天＝${shiftDays(today, 2)}，临期 2 日档）：${second.number}`)
    console.log(`  预警逾期升级用（今天−3 天＝${shiftDays(today, -3)}，逾期升级 3 日档）：${first.number}`)
  }

  // --with-confirmation：第三条的确认单在脚本里走到签认生效（工单 02 冒烟——台账页「确认单」区块与状态翻转展示用）。
  // 生效事务同刻落期限三列（工单 03 真实现）：生效日＝中国时区 2026-11-26（周四）→ 起算 11-27（周五）、
  // 手工重算工作日 27、30、12-01..04、12-07..10——届满 2026-12-10（11/12 月无例外日，纯周末规则）
  if (WITH_CONFIRMATION) {
    const third = db.select().from(issue).where(eq(issue.number, registeredNumbers[2]!)).limit(1).all()[0]!
    const created = createConfirmation(db, ACTOR, third.id, NOW)
    updateContent(db, ACTOR, third.id, { fact: '冒烟第三项（补充后）：手册与作业指导书均已更新，残留一处签署缺失。' }, NOW)
    uploadConfirmationAttachment(db, ACTOR, third.id, {
      originalName: '冒烟依据附件.txt', mediaType: 'text/plain',
      data: Buffer.from('冒烟用确认单依据附件：现场照片清单。', 'utf8'),
    }, NOW)
    submitConfirmation(db, ACTOR, third.id, NOW)
    checkConfirmation(db, ACTOR, third.id, { decision: 'return', comment: '冒烟退回：补一句影响范围说明。' }, NOW)
    updateContent(db, ACTOR, third.id, { fact: '冒烟第三项（重提）：手册与作业指导书均已更新，残留一处签署缺失；影响限于南京基地一处。' }, NOW)
    submitConfirmation(db, ACTOR, third.id, NOW)
    checkConfirmation(db, ACTOR, third.id, { decision: 'pass' }, NOW)
    signConfirmation(db, ACTOR, third.id, { comment: '冒烟签认：同意，按确认事实执行整改。' }, NOW)
    const [signedIssue] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
    if (signedIssue!.status !== 'root_analysis' || signedIssue!.dueOn !== '2026-12-10' || signedIssue!.originalDueOn !== '2026-12-10')
      throw new Error(`确认单生效后问题状态或期限不对：status=${signedIssue!.status} dueOn=${signedIssue!.dueOn}`)
    console.log(`  确认单生效用（已转根因分析、期限 2026-12-10）：${third.number}（确认单 ${created.number}）`)

    // --with-extension（工单 03 冒烟）：对第三条问题走一次「申请延期→单位领导批准」——
    // 当前期限 2026-12-10 → 批准延至 2026-12-31（初始期限保持 2026-12-10，延期历史留旧值与新值）
    if (process.argv.includes('--with-extension')) {
      const requested = request(db, ACTOR, third.id, { requestedDueOn: '2026-12-31', reason: '冒烟延期：备件到货延期，需顺延整改完成日期。' }, NOW)
      approve(db, ACTOR, requested.extensionId, { comment: '冒烟批准：情况属实，同意顺延。' }, NOW)
      const [extended] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
      if (extended!.dueOn !== '2026-12-31' || extended!.originalDueOn !== '2026-12-10')
        throw new Error(`延期批准后期限不对：dueOn=${extended!.dueOn} originalDueOn=${extended!.originalDueOn}`)
      console.log(`  延期链用（当前期限 2026-12-31、初始期限 2026-12-10、延期历史 1 条已批准）：${third.number}`)
    }

      // --with-root-cause（工单 04 冒烟）：第三条（发现项）走「保存根因分析→提交审批→单位领导批准」——
      // 根因已批准的发现项（整改办理页根因区块展示用）；第四、五条（观察项）各走完确认单生效——
      // 第四条根因留在草稿（全链「保存→提交→退回→重提→批准」由冒烟探针经接口打）、第五条根因走批到
      // approved（no_action 处置探针直接用）——处置动作本身都留给冒烟探针经接口打
      if (WITH_ROOT_CAUSE) {
        saveAnalysis(db, ACTOR, third.id, {
          method: 'five_why',
          process: '冒烟根因：为什么未同步→发布无现场核对→发布清单缺检查点→流程设计缺陷。',
          analyst: '史国向',
          evidenceNote: '冒烟依据附件与发布记录。',
          causes: [
            { description: '手册发布流程缺少现场核对环节（冒烟）', basis: '发布清单' },
            { description: '作业指导书版本管理责任不明确（冒烟）', basis: '访谈记录' },
          ],
        }, NOW)
        submitRootCause(db, ACTOR, third.id, NOW)
        approveRootCause(db, ACTOR, third.id, { comment: '冒烟批准：根因分析到位。' }, NOW)
        const [approvedIssue] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
        if (approvedIssue!.rootApprovalStatus !== 'approved' || approvedIssue!.status !== 'action_planning')
          throw new Error(`根因批准后状态不对：rootApprovalStatus=${approvedIssue!.rootApprovalStatus} status=${approvedIssue!.status}`)
        console.log(`  根因已批准的发现项（措施计划阶段）：${third.number}`)

        const observationRows = db.select().from(issue).where(inArray(issue.number, registeredNumbers)).all()
          .filter((r) => r.category === 'observation').sort((a, b) => a.number.localeCompare(b.number))
        if (observationRows.length !== 2) throw new Error(`观察项数量不对：${observationRows.length}（期望 2）`)
        for (const [index, obs] of observationRows.entries()) {
          createConfirmation(db, ACTOR, obs.id, NOW)
          submitConfirmation(db, ACTOR, obs.id, NOW)
          checkConfirmation(db, ACTOR, obs.id, { decision: 'pass' }, NOW)
          signConfirmation(db, ACTOR, obs.id, {}, NOW)
          if (index === 1) {
            saveAnalysis(db, ACTOR, obs.id, {
              method: 'free',
              process: '冒烟根因（观察项 2）：现状核对项已满足要求，分析记录备查。',
              analyst: '史国向',
              evidenceNote: '',
              causes: [{ description: '冒烟观察项根因（第 2 条）', basis: '' }],
            }, NOW)
            submitRootCause(db, ACTOR, obs.id, NOW)
            approveRootCause(db, ACTOR, obs.id, {}, NOW)
            const [obsAfter] = db.select().from(issue).where(eq(issue.id, obs.id)).limit(1).all()
            if (obsAfter!.rootApprovalStatus !== 'approved' || obsAfter!.status !== 'action_planning')
              throw new Error(`观察项根因批准后状态不对：${obsAfter!.number}`)
            console.log(`  观察项 no_action 处置探针用（根因已批准）：${obs.number}`)
          } else {
            const [obsDraft] = db.select().from(issue).where(eq(issue.id, obs.id)).limit(1).all()
            if (obsDraft!.rootApprovalStatus !== 'draft' || obsDraft!.status !== 'root_analysis')
              throw new Error(`观察项草稿态不对：${obsDraft!.number}`)
            console.log(`  观察项全链探针用（根因草稿——探针经接口走保存→提交→退回→重提→批准＋voluntary_action 处置）：${obs.number}`)
          }
        }

        // --with-sms（工单 08 冒烟）：第三条（已生效确认单）首推成功一次（外部编号落集成行——区块渲染用）；
        // 第四条（观察项、确认单已生效）用演示失败开关推一次（集成行失败态——「失败后重试」留给冒烟探针
        // 经接口打，探针须在未开开关的服务上打）；第五条不推（「首推」留给冒烟探针经接口打）。
        // 开关只影响模拟端点回执——问题整行任何字段都不写（本系统主控）
        if (WITH_SMS) {
          const pushed = pushSms(db, ACTOR, third.id, NOW)
          if (pushed.record.status !== 'success' || !pushed.record.externalId)
            throw new Error(`SMS（安全管理体系）首推后状态不对：status=${pushed.record.status} externalId=${pushed.record.externalId}`)
          console.log(`  SMS（安全管理体系）推送用（已成功回执，外部编号 ${pushed.record.externalId}）：${third.number}`)
          const fourthNumber = observationRows[0]!.number
          const [fourthRow] = db.select().from(issue).where(eq(issue.number, fourthNumber)).limit(1).all()
          const failed = pushSms(db, ACTOR, fourthRow!.id, NOW, { simulateFailure: true })
          if (failed.record.status !== 'failure' || failed.record.externalId !== null || failed.record.retryCount !== 0)
            throw new Error(`SMS（安全管理体系）失败推送后状态不对：status=${failed.record.status}`)
          console.log(`  SMS（安全管理体系）失败重试用（已失败、重试次数 0——重试留给冒烟探针经接口打）：${fourthNumber}`)
          console.log(`  SMS（安全管理体系）首推探针用（未推送——推送留给冒烟探针经接口打）：${observationRows[1]!.number}`)
        }

        // --with-actions（工单 05 冒烟）：第三条（根因已批准的发现项）挂纠正＋预防措施各一；
        // 纠正措施走到 completed（已完成）带执行说明与一条证据（首条执行中的联动把问题转 rectifying（整改中）），
        // 预防措施留在 planned（待执行）——前提校验的缺项提示（缺未完成项）探针直接用
        if (WITH_ACTIONS) {
          const causes = db.select().from(rootCause).where(eq(rootCause.issueId, third.id)).orderBy(asc(rootCause.sortOrder)).all()
          if (causes.length < 1) throw new Error('第三条问题没有根因条目')
          createAction(db, ACTOR, third.id, {
            rootCauseId: causes[0]!.id, actionType: 'corrective',
            description: '冒烟纠正措施：更新现场作业指导书并逐项核对签署。',
          }, NOW)
          createAction(db, ACTOR, third.id, {
            rootCauseId: causes[0]!.id, actionType: 'preventive',
            description: '冒烟预防措施：发布流程加入现场核对检查点。',
          }, NOW)
          const actions = db.select().from(correctiveAction).where(eq(correctiveAction.rootCauseId, causes[0]!.id))
            .orderBy(asc(correctiveAction.sortOrder)).all()
          if (actions.length !== 2) throw new Error(`措施数量不对：${actions.length}（期望 2）`)
          transitionAction(db, ACTOR, actions[0]!.id, { to: 'in_progress' }, NOW)
          transitionAction(db, ACTOR, actions[0]!.id, {
            to: 'completed',
            executionNote: '冒烟执行说明：两处指导书已换版，签署补齐，附核对照片。',
          }, NOW)
          uploadActionEvidence(db, ACTOR, actions[0]!.id, {
            originalName: '冒烟执行证据.txt', mediaType: 'text/plain',
            data: Buffer.from('冒烟用执行证据：核对照片清单与换版记录。', 'utf8'),
          }, NOW)
          const [after] = db.select().from(issue).where(eq(issue.id, third.id)).limit(1).all()
          if (after!.status !== 'rectifying') throw new Error(`首条执行中的联动状态不对：status=${after!.status}`)
          console.log(`  措施链用（纠正已完成带说明与证据、预防待执行、问题已转整改中）：${third.number}`)

          // --with-verification（工单 06 冒烟）：全部措施补齐 → 首提验证材料（建验证单与第 1 条记录、
          // 验证单与问题转待验证）→ 上传一件另附材料 → 原发现审计员办第一次验证不通过——
          // 问题回整改中、验证单退回、当次记录与材料冻结；再提/通过/关闭归档留给冒烟探针经接口打
          if (WITH_VERIFICATION) {
            const preventive = actions[1]!
            transitionAction(db, ACTOR, preventive.id, { to: 'in_progress' }, NOW)
            transitionAction(db, ACTOR, preventive.id, {
              to: 'completed',
              executionNote: '冒烟执行说明（预防）：检查点已纳入发布清单第 4 项并宣贯。',
            }, NOW)
            uploadActionEvidence(db, ACTOR, preventive.id, {
              originalName: '冒烟预防证据.txt', mediaType: 'text/plain',
              data: Buffer.from('冒烟用预防措施执行证据：修订后的发布清单截图。', 'utf8'),
            }, NOW)
            const view = submitMaterials(db, ACTOR, third.id, NOW)
            if (!view.verification || view.records.length !== 1 || view.issueStatus !== 'awaiting_verification')
              throw new Error(`首提验证材料后状态不对：issueStatus=${view.issueStatus} records=${view.records.length}`)
            uploadMaterial(db, ACTOR, view.verification.id, {
              originalName: '冒烟验证材料.txt', mediaType: 'text/plain',
              data: Buffer.from('冒烟用另附验证材料：整改前后现场照片对比清单。', 'utf8'),
            }, NOW)
            const concluded = conclude(db, SHI, view.verification.id, 1, {
              method: 'document', conclusion: 'fail', comment: '冒烟验证不通过：作业指导书旧版仍在流转，退回补充整改。',
            }, NOW)
            if (concluded.issueStatus !== 'rectifying' || concluded.verification!.status !== 'returned')
              throw new Error(`第一次验证不通过后状态不对：issueStatus=${concluded.issueStatus} verification=${concluded.verification!.status}`)
            console.log(`  验证链用（措施已齐、验证单 ${view.verification.number} 第 1 次已不通过退回、另附材料 1 件、问题回整改中——再提/通过/关闭归档留给探针）：${third.number}`)
          }
        }
      }
  }
  const [entry] = db.select({ code: auditPlanEntry.code }).from(auditPlanEntry).where(eq(auditPlanEntry.id, e1)).limit(1).all()
  console.log(`冒烟前置数据就绪：下发 ${outcome.dispatchedCount} 张（任务 ${taskId}、条目 ${entry?.code}）；入账问题 ${registeredNumbers.length} 条——`)
  console.log(`  差异标记用（源评估已翻转）：${registeredNumbers[0]}`)
  console.log(`  受控撤销用（待确认）：${registeredNumbers[1]}`)
}

/** 来源快照的宽松解析（读 nature（来源性质）判 RP（建议措施）——观察项类别由此而来） */
function isRpItem(item: typeof assessment.$inferSelect): boolean {
  try {
    const parsed = JSON.parse(item.sourceSnapshotJson ?? '{}') as { nature?: string | null }
    return parsed.nature === 'RP'
  } catch {
    return false
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('冒烟前置数据失败：', error)
  process.exit(1)
})
