// 用户档案的只读查询（M0（里程碑 0）工单 03）：登录页的账号清单、组织树、专业字典、审计员名册。
// 等级与授权只作档案展示（用户确认记录第 2 节第 23、30 项）：等级没有登记就是空值，不推算；
// 授权按整专业的授权记录如实取数，是否仍在有效期内由页面按日期如实标出。
// 名册口径（M1（里程碑 1）工单 04）：绑定了在用「审计员」角色、绑定当天在有效期内的用户入册——M0（里程碑 0）曾按种子写进
// 用户档案（profile_json）的「审计员」标记入册，那一路查询用了 SQLite（嵌入式单文件数据库）专有的函数，
// 与架构决策记录第 1 号「代码不直接写 SQL（结构化查询语言）」略有出入；M1（里程碑 1）落实角色绑定后改按角色取数。
// 授权是名册的属性，不是入册条件：没有任何授权记录的审计员也在册（授权专业显示「无」）；
// 演示管理员没有这个绑定，不在名册里。
import { and, asc, eq, exists, gte, inArray, lte, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appUser, auditorAuthorization, organization, role, standardDiscipline, userRole } from '../db/schema'
import { DISCIPLINE_CODES } from './disciplines'
import { activeRoleBindingConditions } from './role-binding'
import { todayInChina } from '#shared/utils/china-date'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 审计员名册入册条件的角色编码（角色与绑定由种子装入，见 server/db/seed.ts 的 SEED_ROLES 与绑定段） */
const AUDITOR_ROLE_CODE = 'auditor'

/** 一条专业授权记录（整专业）。日期是档案信息，照实返回 */
export interface AuthorizationRow {
  disciplineCode: string
  disciplineName: string
  status: 'active' | 'suspended' | 'revoked'
  validFrom: string
  validUntil: string
}

/** 一个用户的档案：账号、岗位、等级、所属单位与全部授权记录 */
export interface UserProfile {
  id: number
  account: string
  displayName: string
  /** 岗位；未登记为空 */
  jobTitle: string | null
  /** 资质等级：仅档案信息，未登记为空 */
  grade: string | null
  /** 在用 / 停用 */
  status: 'active' | 'inactive'
  organization: { id: number; name: string }
  authorizations: AuthorizationRow[]
}

/** 组织树的一个节点 */
export interface OrgNode {
  id: number
  parentId: number | null
  code: string
  name: string
  /** company / department / branch / site 等分类 */
  kind: string
  status: string
  children: OrgNode[]
}

/** 专业字典的一项 */
export interface DisciplineOption {
  code: string
  name: string
  /** 标记为不适用的专业（如客舱）：没有授权记录，但仍照实列出 */
  notApplicable: boolean
}

/** 登录页用的账号：只要姓名与岗位（假登录无密码，不涉及任何凭据） */
export interface AccountOption {
  account: string
  displayName: string
  jobTitle: string | null
}

const userColumns = {
  id: appUser.id,
  account: appUser.account,
  displayName: appUser.displayName,
  jobTitle: appUser.jobTitle,
  grade: appUser.auditorGrade,
  status: appUser.status,
  organizationId: organization.id,
  organizationName: organization.name,
}

/** 一批用户的全部授权记录，按用户归组（组内按录入先后） */
function authorizationRowsOf(db: Db, userIds: number[]): Map<number, AuthorizationRow[]> {
  const grouped = new Map<number, AuthorizationRow[]>()
  if (!userIds.length) return grouped
  const rows = db.select({
    userId: auditorAuthorization.userId,
    disciplineCode: auditorAuthorization.disciplineCode,
    disciplineName: standardDiscipline.name,
    status: auditorAuthorization.status,
    validFrom: auditorAuthorization.validFrom,
    validUntil: auditorAuthorization.validUntil,
  }).from(auditorAuthorization)
    .innerJoin(standardDiscipline, eq(auditorAuthorization.disciplineCode, standardDiscipline.code))
    .where(inArray(auditorAuthorization.userId, userIds))
    .orderBy(asc(auditorAuthorization.id)).all()
  for (const row of rows) {
    const list = grouped.get(row.userId) ?? []
    list.push({
      disciplineCode: row.disciplineCode,
      disciplineName: row.disciplineName,
      status: row.status as AuthorizationRow['status'],
      validFrom: row.validFrom,
      validUntil: row.validUntil,
    })
    grouped.set(row.userId, list)
  }
  return grouped
}

/** 按条件取用户档案（含所属单位与授权记录），按标识排序 */
function loadUsers(db: Db, condition: SQL | undefined): UserProfile[] {
  const rows = db.select(userColumns).from(appUser)
    .innerJoin(organization, eq(appUser.organizationId, organization.id))
    .where(condition).orderBy(asc(appUser.id)).all()
  if (!rows.length) return []
  const authorizations = authorizationRowsOf(db, rows.map((row) => row.id))
  return rows.map((row) => ({
    id: row.id,
    account: row.account,
    displayName: row.displayName,
    jobTitle: row.jobTitle,
    grade: row.grade,
    status: row.status as UserProfile['status'],
    organization: { id: row.organizationId, name: row.organizationName },
    authorizations: authorizations.get(row.id) ?? [],
  }))
}

/** 在用的全部账号，演示管理员排在最前（录入在先） */
export function listAccounts(db: Db = useDb()): AccountOption[] {
  return db.select({ account: appUser.account, displayName: appUser.displayName, jobTitle: appUser.jobTitle })
    .from(appUser).where(eq(appUser.status, 'active')).orderBy(asc(appUser.id)).all()
}

/** 按账号取一个用户的档案（不论在用还是停用）；账号不存在返回空 */
export function findUserProfile(account: string, db: Db = useDb()): UserProfile | null {
  return loadUsers(db, eq(appUser.account, account))[0] ?? null
}

/** 组织树：父节点在数组里先于子节点，子节点挂到父节点下；父节点缺失的按根节点列出 */
export function orgTree(db: Db = useDb()): OrgNode[] {
  const rows = db.select({
    id: organization.id,
    parentId: organization.parentId,
    code: organization.code,
    name: organization.name,
    kind: organization.kind,
    status: organization.status,
  }).from(organization).orderBy(asc(organization.id)).all()
  const nodes = new Map<number, OrgNode>()
  for (const row of rows) nodes.set(row.id, { ...row, children: [] })
  const roots: OrgNode[] = []
  for (const node of nodes.values()) {
    const parent = node.parentId === null ? undefined : nodes.get(node.parentId)
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

function collectIds(node: OrgNode): number[] {
  return [node.id, ...node.children.flatMap(collectIds)]
}

/** 某个单位及其全部下级的标识；单位不在树里返回空 */
function selfAndDescendantIds(tree: OrgNode[], id: number): number[] | null {
  for (const node of tree) {
    if (node.id === id) return collectIds(node)
    const found = selfAndDescendantIds(node.children, id)
    if (found) return found
  }
  return null
}

/** 专业字典，按分册惯用顺序排列（组织、飞行、签派、客舱、维修、地面保障、货运、安保），字典外的编码排在最后 */
export function listDisciplines(db: Db = useDb()): DisciplineOption[] {
  const rows = db.select({
    code: standardDiscipline.code,
    name: standardDiscipline.name,
    notApplicable: standardDiscipline.notApplicable,
  }).from(standardDiscipline).all()
  const order = (code: string) => {
    const at = (DISCIPLINE_CODES as readonly string[]).indexOf(code)
    return at === -1 ? DISCIPLINE_CODES.length : at
  }
  return [...rows].sort((a, b) => order(a.code) - order(b.code))
}

export interface AuditorFilter {
  /** 专业码：只看在这个专业上有「当天仍有效」授权记录的审计员——记录状态有效，且生效日不晚于今天、到期日不早于今天；不给则不限专业 */
  disciplineCode?: string
  /** 组织标识：只看挂在这个单位及其下级的审计员；不给则不限单位 */
  organizationId?: number
}

/** 筛选值引用了不存在专业或单位 */
export class RosterRejected extends Error {
  constructor(message: string) {
    super(message)
  }
}

/** 审计员名册（M1（里程碑 1）工单 04 口径）：绑定了在用「审计员」角色、绑定当天在有效期内的用户，可按专业与组织收窄，按标识（录入先后）排序。
 *  授权是名册的属性：没有授权记录的审计员照样在册；只有「按专业筛选」才看授权，且只算当天仍有效的授权。
 *  「今天」由调用方传入（一律用 shared/utils/china-date.ts 的 todayInChina），测试里可以给定日期；
 *  有效期边界与权限判定（permission-service 的 permissionsOf）同一口径：生效日与截止日当天都算在内 */
export function listAuditors(filter: AuditorFilter, db: Db = useDb(), today: string = todayInChina()): UserProfile[] {
  const conditions: SQL[] = [
    // 入册条件：存在一条在用且当天有效的「审计员」角色绑定（查询构建器的 exists 子查询，
    // 「在用且当天有效」的四项条件与权限判定共用一份——role-binding.ts 的 activeRoleBindingConditions，
    // 这里只追加名册专属的「角色编码是审计员」；取代原先按档案标记取人的专有查询）
    exists(db.select({ id: userRole.id }).from(userRole)
      .innerJoin(role, eq(userRole.roleId, role.id))
      .where(and(
        eq(userRole.userId, appUser.id),
        eq(role.code, AUDITOR_ROLE_CODE),
        ...activeRoleBindingConditions(today),
      ))),
  ]
  if (filter.disciplineCode !== undefined) {
    const known = db.select({ code: standardDiscipline.code }).from(standardDiscipline)
      .where(eq(standardDiscipline.code, filter.disciplineCode)).get()
    if (!known) throw new RosterRejected(`未知的专业编码：${filter.disciplineCode}`)
    // 按专业筛选只算「记录状态有效且当天在有效期内」的授权：暂停、撤销、过期或还没生效的都不算
    // （授权的到期日不允许为空，与角色绑定可空到期日不同，所以这里不用判空）
    conditions.push(exists(db.select({ id: auditorAuthorization.id }).from(auditorAuthorization)
      .where(and(
        eq(auditorAuthorization.userId, appUser.id),
        eq(auditorAuthorization.disciplineCode, filter.disciplineCode),
        eq(auditorAuthorization.status, 'active'),
        lte(auditorAuthorization.validFrom, today),
        gte(auditorAuthorization.validUntil, today),
      ))))
  }
  if (filter.organizationId !== undefined) {
    const ids = selfAndDescendantIds(orgTree(db), filter.organizationId)
    if (!ids) throw new RosterRejected('组织不存在')
    conditions.push(inArray(appUser.organizationId, ids))
  }
  return loadUsers(db, and(...conditions))
}

/** 被审计单位人员的一行（整改责任人候选——只给选择框用的最小字段） */
export interface UnitPersonOption {
  id: number
  displayName: string
  jobTitle: string | null
  organizationName: string
}

/**
 * 责任部门（含下级组织）的在用账号，作问题「整改责任人」的候选（ACTION-01 责任单位与责任人）。
 * 走查发现：问题草稿与确认单补充原先只能从审计员名册里选责任人，选不到被审计单位的人。
 * 部门不存在时报错；部门存在但还没有账号时返回空数组——由页面退回审计员名册并提示，不卡住必填项。
 * 按标识（录入先后）排序。
 */
export function listUnitPeople(departmentId: number, db: Db = useDb()): UnitPersonOption[] {
  const ids = selfAndDescendantIds(orgTree(db), departmentId)
  if (!ids) throw new RosterRejected('组织不存在')
  return db.select({
    id: appUser.id,
    displayName: appUser.displayName,
    jobTitle: appUser.jobTitle,
    organizationName: organization.name,
  }).from(appUser)
    .innerJoin(organization, eq(appUser.organizationId, organization.id))
    .where(and(inArray(appUser.organizationId, ids), eq(appUser.status, 'active')))
    .orderBy(asc(appUser.id)).all()
}
