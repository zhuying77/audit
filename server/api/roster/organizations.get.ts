// 组织树（名册页左侧）：公司、部门、分公司、站点的层级，供展示与按单位筛选名册
import { withMissingTableReason } from '../../utils/http-errors'
import { orgTree } from '../../utils/user-service'

export default defineEventHandler(() => withMissingTableReason(() => ({ items: orgTree() })))
