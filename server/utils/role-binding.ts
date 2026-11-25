// 角色绑定的「在用且当天有效」共享条件（M1（里程碑 1，检查单）工单 05 的附加任务，源自评审 R12 建议第 3 条）：
// 权限判定（permission-service.ts 的 permissionsOf）与审计员名册（user-service.ts 的 listAuditors）
// 原本各写了一份同一口径的条件——前者用 raw sql（结构化查询语言的裸片段）模板、后者用查询构建器，
// 现收拢到这里一份，两边都改用，行为完全不变（两边的既有测试照过即证）。
// 口径（规格「按人授权」一节）：绑定在用（status=active）＋角色在用（status=active）＋当天在有效期内
// ——生效日不晚于「今天」、到期日为空或不早于「今天」，生效日与截止日当天都算有效（与 china-date 的 isExpiredOn 同口径）。
// 与两个使用方都无关的专属条件（名册只认「审计员」角色编码、权限判定按指定用户）不在这里，由各使用方自己追加。
import { eq, gte, isNull, lte, or, type SQL } from 'drizzle-orm'
import { role, userRole } from '../db/schema'

/** 「在用且当天有效」的角色绑定条件（绑定状态、角色状态、生效日、到期日四项），供在 user_role 与 role 联接之后
 *  传给 and(...) 使用（到期日的「为空或不早于今天」是 or 组合，drizzle 的 or 允许返回空，所以类型含 undefined）。
 *  「今天」由调用方传入（一律用 shared/utils/china-date.ts 的 todayInChina），测试里可以给定日期 */
export function activeRoleBindingConditions(today: string): (SQL | undefined)[] {
  return [
    eq(userRole.status, 'active'),
    eq(role.status, 'active'),
    // 生效日与截止日都是「年-月-日」，与「今天」按同一格式比较；截止日当天仍算有效
    lte(userRole.validFrom, today),
    or(isNull(userRole.validUntil), gte(userRole.validUntil, today)),
  ]
}
