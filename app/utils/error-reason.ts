/** 从请求错误里取出给用户看的原因。服务端把原因放在响应体 message；状态行短语可能为空，只作兜底 */
export function errorReason(err: unknown, fallback = '操作失败，请稍后重试'): string {
  const e = err as { data?: { message?: string; statusMessage?: string }; statusMessage?: string } | null
  return e?.data?.message || e?.data?.statusMessage || e?.statusMessage || fallback
}
