// 配置版本列表（只读）：全部配置编码的全部版本，status 为 active 的即各编码当前生效的版本
import { readableDbError } from '../utils/db-http'
import { listSettingVersions } from '../utils/setting-service'

export default defineEventHandler(() => readableDbError(() => ({ items: listSettingVersions() })))
