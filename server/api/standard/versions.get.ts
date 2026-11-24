// 已发布的标准版本清单（T5）：条款库与标准检查单页的版本筛选下拉选项来源。
import { withMissingTableReason } from '../../utils/http-errors'
import { listPublishedVersions } from '../../utils/item-library-service'

export default defineEventHandler(() => withMissingTableReason(() => ({ items: listPublishedVersions() })))
