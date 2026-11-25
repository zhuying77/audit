// 接口报错的统一出口（M0 工单 03，本工单新增的接口共用；与校核接口的 review-http.ts 同类）。
// 约定：给用户看的原因放响应体 message；状态行只用标准状态短语。
// 未处理的服务端错误会被框架统一替换成「Server Error」（生产构建；开发模式才显示原始错误），用户看不到原因；
// 要给用户看的原因必须用 createError 明确给出——与上传接口处理「存档未归位」是同一做法。
import { createError, type H3Error } from 'h3'

/** 请求被拒绝（400）：筛选值不合法、账号不存在或已停用等，原因放响应体 message */
export function badRequest(message: string): H3Error {
  return createError({ statusCode: 400, statusMessage: 'Bad Request', message })
}

/** 资源不存在（404）：M1（里程碑 1）工单 06 起检查单的读接口共用；原因放响应体 message */
export function notFound(message: string): H3Error {
  return createError({ statusCode: 404, statusMessage: 'Not Found', message })
}

/** 认出「库里没有这张表」并给出给用户看的原因；别的情况返回空 */
export function missingTableReason(error: unknown): string | null {
  const message = error instanceof Error ? error.message : ''
  const table = /^no such table: ([A-Za-z0-9_]+)$/.exec(message)?.[1]
  return table ? `数据库里没有数据表「${table}」：这个库可能还没有执行迁移，或者连接的不是预期的库` : null
}

/** 执行一段读库操作：库里没有表时，把错误换成带可读原因的 500（仍按服务端故障返回），其余错误原样抛出。
 *  库还没有执行迁移（或连错了库）时，读基础身份各表的接口报的就是它；登录页据此如实说明为什么列不出账号 */
export function withMissingTableReason<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    const reason = missingTableReason(error)
    if (reason) throw createError({ statusCode: 500, statusMessage: 'Internal Server Error', message: reason })
    throw error
  }
}
