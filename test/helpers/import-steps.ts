// 标准导入端到端的步骤辅助（M3（里程碑 3，整改闭环）里程碑末专项清理提取）：上传、评审定位、
// 整批推进与拒绝原因串四件原先在六个端到端/查询测试文件里各持一份逐字副本（e2e-checklist、
// item-library-query、e2e-m2-plan-execution、e2e-m3-rectification、publish-diff-pdf、e2e-standard-import
// ——工单 09 评审 R23（第 23 轮）登记的「四辅助第五六份」增殖），收在这一份，持副本文件改引删副本。
// 接口请求一律走 test/helpers/api-session 的 apiFetch（带登录会话）。
import type { FetchError } from 'ofetch'
import { apiFetch } from './api-session'

/** 上传一份标准文件（multipart（多部分表单）），返回批次状态；extra 追加同名表单字段（按人授权等用例） */
export const uploadFile = async (name: string, data: Buffer, extra: Record<string, string> = {}) => {
  const fd = new FormData()
  fd.append('file', new Blob([data]), name)
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return apiFetch<{ status: string; batchId?: number; existing?: { id: number } }>('/api/import/upload', { method: 'POST', body: fd })
}

/** 评审（校核）接口的定位前缀 */
export const reviewUrl = (id: number) => `/api/import/batches/${id}/review`

/** 把一个批次的全部条款推进到「已校核」：逐条处置残余（忽略+原因）并批量确认（confirm-batch） */
export async function reviewAll(batchId: number) {
  const ov = await apiFetch<{ items: { id: number }[] }>(reviewUrl(batchId))
  for (const it of ov.items) {
    const d = await apiFetch<{ residuals: { index: number; disposition: unknown }[] }>(`${reviewUrl(batchId)}/${it.id}`)
    for (const r of d.residuals) {
      if (!r.disposition)
        await apiFetch(`${reviewUrl(batchId)}/${it.id}/residuals`, { method: 'POST', body: { index: r.index, action: 'ignored', note: '测试处置：已对照原件核对' } })
    }
  }
  await apiFetch(`${reviewUrl(batchId)}/confirm-batch`, { method: 'POST', body: {} })
}

/** 把一个批次的全部条款推进到「已校核」（逐条确认版——publish-diff-pdf 的口径，与批量确认版语义不同，
 *  两版并存具名区分）：逐条处置残余（忽略+原因）并逐条 confirm */
export async function reviewAllByItem(batchId: number) {
  const ov = await apiFetch<{ items: { id: number }[] }>(reviewUrl(batchId))
  for (const it of ov.items) {
    const d = await apiFetch<{ residuals: { index: number; disposition: unknown }[] }>(`${reviewUrl(batchId)}/${it.id}`)
    for (const r of d.residuals) {
      if (!r.disposition)
        await apiFetch(`${reviewUrl(batchId)}/${it.id}/residuals`, { method: 'POST', body: { index: r.index, action: 'ignored', note: '测试处置：已对照原件核对' } })
    }
    await apiFetch(`${reviewUrl(batchId)}/${it.id}/confirm`, { method: 'POST', body: {} })
  }
}

/** 拒绝响应的可读原因（整包 JSON（JavaScript 对象表示法）串——断言 toContain 用） */
export const rejectReason = (e: unknown) => JSON.stringify((e as FetchError<any>).data)
