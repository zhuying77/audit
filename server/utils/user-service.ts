// 用户档案的只读查询（M0 工单 03）：登录页的账号清单、组织树、专业字典、审计员名册。
// 等级与授权只作档案展示（用户确认记录第 2 节第 23、30 项）：等级没有登记就是空值，不推算；
// 授权按整专业的授权记录取数——「有效」指记录状态，是否仍在有效期内由页面按日期如实标出。
// 名册口径（演示期）：种子在用户档案（profile_json）里标记为「审计员」的用户入册——授权是名册的属性，不是入册条件，
// 所以没有任何授权记录的审计员也在册（授权专业显示「无」）；演示管理员没有这个标记，不在名册里。
// M1 落实角色绑定后，改为按「审计员」角色取人。
import { and, asc, eq, exists, inArray, sql, type SQL } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appUser, auditorAuthorization, organization, standardDiscipline } from '../db/schema'
import { DISCIPLINE_CODES } from './disciplines'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 种子写进用户档案（profile_json）的类别标记里，表示「审计员」的那个值（见 server/db/seed.ts 的 seedKind）。
 *  两处各写一次，靠名册测试守着不走样：种子改了标记而这里没跟上，名册测试会立刻失败 */
const SEED_AUDITOR_KIND = 'auditor'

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
  /** 专业码：只看在这个专业上有「有效」授权记录的审计员；不给则不限专业 */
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

/** 审计员名册（演示期口径）：用户档案里带种子「审计员」标记的用户，可按专业与组织收窄，按标识（录入先后）排序。
 *  授权是名册的属性：没有授权记录的审计员照样在册；只有「按专业筛选」才看授权 */
export function listAuditors(filter: AuditorFilter, db: Db = useDb()): UserProfile[] {
  const conditions: SQL[] = [
    // 入册条件：种子在档案里标记为「审计员」
    sql`json_extract(${appUser.profileJson}, '$.seedKind') = ${SEED_AUDITOR_KIND}`,
  ]
  if (filter.disciplineCode !== undefined) {
    const known = db.select({ code: standardDiscipline.code }).from(standardDiscipline)
      .where(eq(standardDiscipline.code, filter.disciplineCode)).get()
    if (!known) throw new RosterRejected(`未知的专业编码：${filter.disciplineCode}`)
    conditions.push(exists(db.select({ id: auditorAuthorization.id }).from(auditorAuthorization)
      .where(and(
        eq(auditorAuthorization.userId, appUser.id),
        eq(auditorAuthorization.disciplineCode, filter.disciplineCode),
        eq(auditorAuthorization.status, 'active'),
      ))))
  }
  if (filter.organizationId !== undefined) {
    const ids = selfAndDescendantIds(orgTree(db), filter.organizationId)
    if (!ids) throw new RosterRejected('组织不存在')
    conditions.push(inArray(appUser.organizationId, ids))
  }
  return loadUsers(db, and(...conditions))
}
