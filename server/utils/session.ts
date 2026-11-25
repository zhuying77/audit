// 演示会话（M0（里程碑 0）工单 03）：假登录——在登录页选中种子账号即建立会话，无密码。
// 依据是规格（.scratch/foundation-m0/spec.md「演示登录」）。它与架构决策记录第 1 号「假登录（选角色即进）」相对应：
// 决策记录定的是用假登录替代真实登录、选一个身份即进；规格把它落为选择演示账号
// （角色绑定随 M1（里程碑 1）工单 02 装入种子，登录即取得角色与权限）。
// 会话标识存在 Cookie（会话小甜饼）里：值是账号名，仅 HTTP（超文本传输协议）可读（页面脚本读不到），
// 之后每次请求由浏览器自动带上，「当前用户」接口据此查出用户；开发服务器重启后会话照样有效。
// 不签名、服务端不记会话表，这是有意的取舍：
//   假登录下任何人都能选任意账号，签名挡不住冒用；服务端会话表在开发服务器重启后会丢失，反而不「保持有效」。
//   代价是「退出」只让浏览器丢弃标识，服务端无法吊销已被复制的旧标识——演示版接受。
// 这里回答「当前是谁、持有什么」：SessionUser 带 roles（角色编码）与 permissions（权限码并集），
// 由 permission-service.ts 的 permissionsOf 按当天日期查出（「今天」用 shared/utils/china-date.ts 的那一份实现，
// 前后端共用）。
// M1（里程碑 1）工单 01 的登录门在服务端中间件 server/middleware/auth-gate.ts——它用 currentUser 判断请求算不算已登录；
// 权限判定在 server/utils/permission-service.ts 的 requirePermission（工单 02）：受控接口用它放行持有对应权限的登录用户。
// 没带会话标识的请求直接按未登录返回，不查库：
// 这样库还没有迁移（没有用户表）时，登录门与「当前用户」接口对没带标识的请求照样正常回答。
import { deleteCookie, getCookie, setCookie, type H3Event } from 'h3'
import { findUserProfile, type UserProfile } from './user-service'
import { permissionsOf } from './permission-service'
import { useDb } from '../db'
import { todayInChina } from '#shared/utils/china-date'

/** 会话标识所在的 Cookie（会话小甜饼）名 */
export const SESSION_COOKIE = 'audit_session'
/** 会话有效期：七天（单位秒） */
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
/** 账号名的合法形态：字母、数字、下划线、点、连字符，最长 64 个字符；也用来挡住手工改坏的 Cookie（会话小甜饼）值 */
const ACCOUNT_PATTERN = /^[a-z0-9_.-]{1,64}$/i

/** 框架页与「我的档案」需要的当前用户信息 */
export interface SessionUser {
  id: number
  account: string
  displayName: string
  /** 岗位；未登记为空 */
  jobTitle: string | null
  /** 资质等级：仅档案信息，不绑定操作权限；未登记为空 */
  grade: string | null
  organization: { id: number; name: string }
  /** 记录状态为「有效」的专业授权（仅档案展示）；带截止日，界面据此标「已过期」 */
  disciplines: { code: string; name: string; validUntil: string }[]
  /** 持有的角色编码（M1（里程碑 1）工单 02：判定口径内的绑定对应的角色，按绑定录入先后；口径见 permission-service.ts） */
  roles: string[]
  /** 持有的权限码并集（八个权限码的定义在 permission-service.ts 一处；页面据此显示受控入口，服务端校验不依赖它） */
  permissions: string[]
}

/** 登录被拒绝（账号格式不对、不存在或已停用） */
export class LoginRejected extends Error {
  constructor(message: string) {
    super(message)
  }
}

function toSessionUser(profile: UserProfile): SessionUser {
  const { roles, permissions } = permissionsOf(useDb(), profile.id, todayInChina())
  return {
    id: profile.id,
    account: profile.account,
    displayName: profile.displayName,
    jobTitle: profile.jobTitle,
    grade: profile.grade,
    organization: profile.organization,
    disciplines: profile.authorizations
      .filter((a) => a.status === 'active')
      .map((a) => ({ code: a.disciplineCode, name: a.disciplineName, validUntil: a.validUntil })),
    roles,
    permissions,
  }
}

/** 请求带来的会话标识（账号名）；没带或形态不对返回空 */
export function sessionAccount(event: H3Event): string | null {
  const value = getCookie(event, SESSION_COOKIE)
  return value && ACCOUNT_PATTERN.test(value) ? value : null
}

/** 当前登录用户：没登录、账号不存在或已停用，都返回空。没带会话标识时不查库 */
export function currentUser(event: H3Event): SessionUser | null {
  const account = sessionAccount(event)
  if (!account) return null
  const profile = findUserProfile(account)
  return profile?.status === 'active' ? toSessionUser(profile) : null
}

/** 选中账号即登录：账号必须存在且在用；成功时把账号名写进仅 HTTP（超文本传输协议）可读的 Cookie（会话小甜饼） */
export function login(event: H3Event, account: string): SessionUser {
  if (!ACCOUNT_PATTERN.test(account)) throw new LoginRejected('账号格式不正确')
  const profile = findUserProfile(account)
  if (!profile) throw new LoginRejected('账号不存在')
  if (profile.status !== 'active') throw new LoginRejected('账号已停用，不能登录')
  setCookie(event, SESSION_COOKIE, account, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  })
  return toSessionUser(profile)
}

/** 退出登录：让浏览器丢弃会话标识 */
export function logout(event: H3Event): void {
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
}
