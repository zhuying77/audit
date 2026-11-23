// 配置版本列表（只读）：全部配置编码的全部版本，status 为 active 的即各编码当前生效的版本
import { withMissingTableReason } from '../utils/http-errors'
import { listSettingVersions } from '../utils/setting-service'

export default defineEventHandler(() => withMissingTableReason(() => ({ items: listSettingVersions() })))
