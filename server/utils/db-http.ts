// 接口层的数据库出错翻译（M0 工单 03，本工单新增的接口共用）。
// 未处理的服务端错误会被框架统一替换成「Server Error」（生产构建；开发模式才显示原始错误），用户看不到原因；
// 要给用户看的原因必须用 createError 明确给出——与上传接口处理「存档未归位」是同一做法。
// 这里只认一种情况：库里没有这张表。库还没有执行迁移（或连错了库）时，读基础身份各表的接口报的就是它，
// 登录页据此如实说明为什么列不出账号。别的错误原样抛出，不改写成别的东西。
import { createError } from 'h3'

/** 认出「库里没有这张表」并给出给用户看的原因；别的情况返回空 */
export function missingTableReason(error: unknown): string | null {
  const message = error instanceof Error ? error.message : ''
  const table = /^no such table: ([A-Za-z0-9_]+)$/.exec(message)?.[1]
  return table ? `数据库里没有数据表「${table}」：这个库可能还没有执行迁移，或者连接的不是预期的库` : null
}

/** 包住接口里的数据库读取：库里没有表时给出可读原因（仍按服务端故障 500 返回），其余错误原样抛出 */
export function readableDbError<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    const reason = missingTableReason(error)
    if (reason) throw createError({ statusCode: 500, statusMessage: 'Internal Server Error', message: reason })
    throw error
  }
}
