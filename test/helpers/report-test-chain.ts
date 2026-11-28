// 报告侧测试的建链助手（M4（里程碑 4，报告）工单 05 测试前置——R11（第 11 轮）判断题2 处置承诺的收拢）：
// test/cr-report-service.test.ts 与 test/cr-finalize.test.ts 原先各持一份逐行同款的助手（约 70—90 行：
// 操作人、组织、实例/评估/问题定位、按计划填写一张实例 fillExecution、异常原因 caughtReason），
// 收在这一份（照 test/helpers/test-isolation.ts 与 test/helpers/import-steps.ts 先例），两个既有文件改引；
// 本票新建的 test/ar-report-service.test.ts 用同一份助手做任务侧扩展。fillExecution 统一取两份中较全的
// 一份（perKey 另支持 omitDate〔跳过评估日期〕与 skip〔整项不动〕——cr-finalize 的调用不用这两项，
// 行为不变）。断言与既有调用形态零改动：各文件以解构取用，裸函数名调用照旧。
import { and, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import {
  appUser, assessment, checklistExecution, issue, organization,
} from '../../server/db/schema'
import { saveAssessment, type SaveAssessmentInput } from '../../server/utils/execution-service'

/** 报告侧测试的库句柄（与服务层各文件的 Dbx 同构） */
export type ReportTestDb = BetterSQLite3Database<typeof import('../../server/db/schema')>

/** 建链操作人（与服务层 PlanActor／ReportActor 的共通形状） */
export interface ReportChainActor {
  id: number
  account: string
  displayName: string
}

/** 工厂的固定项：建链通用时刻（两张既有文件的同值常量——fillExecution 存评估用它）与被审计单位编码 */
export interface ReportChainOptions {
  now: string
  siteCode: string
}

/** 报告侧建链助手的一揽子返回（各文件解构取用，裸函数名调用照旧） */
export interface ReportTestChain {
  /** 演示管理员的用户标识（直插构造行的 grantedBy 等用） */
  adminId: number
  /** 演示管理员操作人（持全部权限码） */
  ACTOR: ReportChainActor
  /** 审计员史国向（持 ORG（组织）专业授权——常见组长/负责人） */
  SHI: ReportChainActor
  /** 审计员张志明（持 ORG（组织）专业授权——第二任务负责人） */
  ZHANG: ReportChainActor
  /** 按账号查用户标识（不存在即抛——建链数据错了要立刻炸出来） */
  userIdByAccount: (account: string) => number
  /** 按组织编码查组织标识 */
  orgIdByCode: (code: string) => number
  /** 被审计单位（siteCode 对应组织）的标识——草稿问题的责任部门用 */
  unitNJ: number
  /** 定位一张实例的某个检查项评估行 */
  itemRow: (executionId: number, itemKey: string) => typeof assessment.$inferSelect
  /** 计划行对应的执行实例 */
  executionOfRow: (planChecklistId: number) => typeof checklistExecution.$inferSelect
  /** 重取实例行（取最新 updated_revision 等用） */
  reloadExecution: (executionId: number) => typeof checklistExecution.$inferSelect
  /** 一张实例的全部在范围标准项键（按排序号升序） */
  activeStandardKeys: (executionId: number) => string[]
  /** 评估行派生的问题行 */
  issueOf: (assessmentId: number) => typeof issue.$inferSelect
  /** 一张实例的标准项按计划填写（perKey 逐项覆盖结论/日期/参考文件/是否带完整草稿问题；skip 整项不动；
   *  omitDate 该项不填评估日期——派生问题「补齐前不派生」等形态用） */
  fillExecution: (executionId: number, actor: ReportChainActor, plan: {
    defaultDate: string
    perKey?: Record<string, { conclusion?: string; date?: string; omitDate?: boolean; draft?: boolean; refs?: string[] }>
    skip?: string[]
  }) => void
}

/**
 * 报告侧建链助手工厂：两个 CR（符合性报告）测试文件与 AR（审计报告）测试文件共用一份
 * （原先逐行同款的两份收拢——见文件头注释）。now 为建链通用时刻（存评估用），siteCode 为被审计单位编码。
 */
export function createReportTestChain(db: ReportTestDb, options: ReportChainOptions): ReportTestChain {
  const { now, siteCode } = options

  const userIdByAccount = (account: string) => {
    const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
    if (!row) throw new Error(`用户 ${account} 不存在`)
    return row.id
  }
  const actorOf = (account: string, displayName: string): ReportChainActor =>
    ({ id: userIdByAccount(account), account, displayName })

  const orgIdByCode = (code: string) => {
    const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
    if (!row) throw new Error(`组织 ${code} 不存在`)
    return row.id
  }
  const unitNJ = orgIdByCode(siteCode)

  const itemRow = (executionId: number, itemKey: string) => {
    const [row] = db.select().from(assessment).where(and(eq(assessment.executionId, executionId), eq(assessment.itemKey, itemKey))).limit(1).all()
    if (!row) throw new Error(`实例 ${executionId} 没有检查项 ${itemKey}`)
    return row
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
  const activeStandardKeys = (executionId: number) =>
    db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
      .filter((r) => r.isActive && r.sourceType === 'standard')
      .sort((a, z) => a.sortOrder - z.sortOrder)
      .map((r) => r.itemKey)
  const issueOf = (assessmentId: number) => {
    const [row] = db.select().from(issue).where(eq(issue.assessmentId, assessmentId)).limit(1).all()
    if (!row) throw new Error(`评估 ${assessmentId} 没有问题行`)
    return row
  }

  function fillExecution(executionId: number, actor: ReportChainActor, plan: {
    defaultDate: string
    perKey?: Record<string, { conclusion?: string; date?: string; omitDate?: boolean; draft?: boolean; refs?: string[] }>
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
        ...(p?.refs ? { referenceDocuments: p.refs } : {}),
      }
      if (conclusion === 'not_applicable') payload.notApplicableReason = '演示不适用：公司无对应业务场景。'
      if (p?.draft) payload.draftIssue = {
        fact: `演示不符合事实（${key}）。`, severity: 2, likelihood: 3,
        departmentId: unitNJ, responsiblePersonId: actor.id,
      }
      saveAssessment(db, actor, executionId, key, payload, now)
    }
  }

  return {
    adminId: userIdByAccount('admin'),
    ACTOR: actorOf('admin', '演示管理员'),
    SHI: actorOf('shiguoxiang', '史国向'),
    ZHANG: actorOf('zhangzhiming', '张志明'),
    userIdByAccount, orgIdByCode, unitNJ,
    itemRow, executionOfRow, reloadExecution, activeStandardKeys, issueOf, fillExecution,
  }
}

/** 异常的可读原因（断言 toContain 用——两个 CR（符合性报告）测试文件的同款收拢） */
export const caughtReason = (e: unknown): string => (e instanceof Error ? e.message : String(e))
