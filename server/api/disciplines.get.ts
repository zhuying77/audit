// 专业字典：八个专业分册的编码、中文名与「不适用」标记（名册页专业筛选项的出处）
import { withMissingTableReason } from '../utils/http-errors'
import { listDisciplines } from '../utils/user-service'

export default defineEventHandler(() => withMissingTableReason(() => ({ items: listDisciplines() })))
