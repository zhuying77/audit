// 查询字符串参数的公共提取器（T5 评审 R06 建议：三个 /api/standard 只读端点各写一份 str 收拢至此）。
// 约定：查询参数只认字符串；空串、非字符串（数组等）与缺失都视为「没传」。
/** 取非空字符串参数；没传返回 undefined */
export function queryStringParam(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

/** 取「去首尾空白后非空」的字符串参数（定位类参数用它：空白等价于没传）；没传返回 undefined */
export function queryStringParamTrimmed(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** 取单值查询参数：重复键时取首个（其余忽略）、其余原样返回（类型与取值校验交给各服务层——analysis（分析）看板各接口取参用它，不再各写一份 single） */
export function querySingleParam(v: unknown): unknown {
  return Array.isArray(v) ? v[0] : v
}
