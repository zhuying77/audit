// 批量确认整批：只确认「待校核且可确认」的条款，其余逐条返回原因。
// 不接受指定条款：显式传空列表或请求体读不出来时若按整批处理，等于在出错时放开了影响最大的操作。
export default defineEventHandler((event) => {
  const { batchId } = reviewIds(event)
  return reviewResult(() => confirmMany(batchId))
})
