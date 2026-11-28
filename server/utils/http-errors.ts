// 接口报错的统一出口（M0（里程碑 0）工单 03，本工单新增的接口共用；与校核接口的 review-http.ts 同类）。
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

/** 无权操作（403）：M2（里程碑 2，计划与执行）工单 05 起执行侧接口共用（分工与任务角色的校验在服务层）；原因放响应体 message */
export function forbidden(message: string): H3Error {
  return createError({ statusCode: 403, statusMessage: 'Forbidden', message })
}

/**
 * 领域异常到接口响应的共用映射（M1（里程碑 1）工单 07 抽出）：执行一段操作——
 * 抛出「被拒绝」异常转成 400、抛出「找不到」异常或操作返回空值转成 404，其余错误原样抛出。
 * 异常类与「返回空值时的 404 文案」由调用方传入（检查单传自定义检查单的异常类，校核接口传 ReviewRejected / ReviewNotFound 与「批次不存在」）；
 * 「被拒绝」异常类可省略（纯读接口没有 400 的领域异常，工单 09 的事件清单接口即此用法）。
 * 原因一律放响应体 message（用本文件现成的 badRequest 与 notFound），状态行只用标准短语。
 * 数据约定（.scratch/checklist-m1/spec.md）：领域异常到接口响应的映射用一个共用函数，不每个模块抄一份。
 * M2（里程碑 2，计划与执行）工单 05 起加可选「无权」异常类（转 403，执行侧的分工校验异常用——共用函数此前不支持 403，执行侧曾因此另写一份，R13（第 13 轮）评审后收回）。
 */
export function domainResult<T>(run: () => T, errors: {
  /** 操作被业务规则拒绝（400）时抛的异常类；纯读接口可省略 */
  rejected?: new (message: string) => Error
  /** 目标对象不存在（404）时抛的异常类 */
  missing: new (message: string) => Error
  /** 操作返回空值（null）时的 404 文案 */
  missingMessage: string
  /** 无权操作（403）时抛的异常类；无权限形态的接口可省略 */
  forbidden?: new (message: string) => Error
}): T {
  try {
    const result = run()
    if (result === null) throw notFound(errors.missingMessage)
    return result
  } catch (e) {
    if (errors.rejected && e instanceof errors.rejected) throw badRequest(e.message)
    if (errors.forbidden && e instanceof errors.forbidden) throw forbidden(e.message)
    if (e instanceof errors.missing) throw notFound(e.message)
    throw e
  }
}

/** 认出「库里没有这张表」并给出给用户看的原因；别的情况返回空 */
export function missingTableReason(error: unknown): string | null {
  const message = error instanceof Error ? error.message : ''
  const table = /^no such table: ([A-Za-z0-9_]+)$/.exec(message)?.[1]
  return table ? `数据库里没有数据表「${table}」：这个库可能还没有执行迁移，或者连接的不是预期的库` : null
}

/**
 * domainResult 的异步版（M4（里程碑 4，报告）工单 06 加）：映射口径与同步版逐字一致，只是把回调的
 * await 纳入 try——同步版的 catch 只拦回调同步抛出的异常，异步回调的拒绝会逃逸成 500（工单 06 的
 * 导出接口在真实冒烟里实测踩中）。既有同步调用方不受影响。
 */
export async function domainResultAsync<T>(run: () => Promise<T>, errors: {
  rejected?: new (message: string) => Error
  missing: new (message: string) => Error
  missingMessage: string
  forbidden?: new (message: string) => Error
}): Promise<T> {
  try {
    const result = await run()
    if (result === null) throw notFound(errors.missingMessage)
    return result
  } catch (e) {
    if (errors.rejected && e instanceof errors.rejected) throw badRequest(e.message)
    if (errors.forbidden && e instanceof errors.forbidden) throw forbidden(e.message)
    if (e instanceof errors.missing) throw notFound(e.message)
    throw e
  }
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
