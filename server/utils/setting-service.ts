// 配置版本的只读查询（M0（里程碑 0）工单 03）：全部配置编码的全部版本（草稿、当前生效、历史版本），按编码与修订号排序。
// 只读：新增、修改、启停与完整的参数管理界面不在本切片（规格「Out of Scope（不在本切片范围）」一节）。
import { asc, desc, eq } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { useDb } from '../db'
import { appSetting, appUser } from '../db/schema'

type Db = BetterSQLite3Database<typeof import('../db/schema')>

/** 一个配置版本 */
export interface SettingVersion {
  id: number
  /** 配置编码（规格登记的键名，如 risk_matrix） */
  code: string
  name: string
  /** 修订号，从 1 起 */
  revisionNo: number
  /** draft=草稿 / active=当前生效 / historical=历史版本 */
  status: 'draft' | 'active' | 'historical'
  /** 生效日期；草稿可以为空 */
  effectiveAt: string | null
  /** 录入人姓名；录入人账号已不存在时为空 */
  createdBy: string | null
  /** 录入时间 */
  createdAt: string
  /** 配置取值（已解析；结构由各类配置自行约定） */
  value: unknown
}

/** 全部配置版本：同一编码的修订号从大到小，编码按字母序 */
export function listSettingVersions(db: Db = useDb()): SettingVersion[] {
  const rows = db.select({
    id: appSetting.id,
    code: appSetting.code,
    name: appSetting.name,
    revisionNo: appSetting.revisionNo,
    status: appSetting.status,
    effectiveAt: appSetting.effectiveAt,
    createdBy: appUser.displayName,
    createdAt: appSetting.createdAt,
    valueJson: appSetting.valueJson,
  }).from(appSetting)
    .leftJoin(appUser, eq(appSetting.createdBy, appUser.id))
    .orderBy(asc(appSetting.code), desc(appSetting.revisionNo)).all()
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    revisionNo: row.revisionNo,
    status: row.status as SettingVersion['status'],
    effectiveAt: row.effectiveAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    value: JSON.parse(row.valueJson),
  }))
}
