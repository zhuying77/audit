// 界面共用的展示格式化（R16（第 16 轮）判断题①收拢：整改办理页与整改验证页各自手写的字节大小
// 格式化是两份同构副本，收进这一份单一来源——展示口径逐字不变）。
// 两档紧凑格式：不足 1MB（兆字节）按 KB（千字节）向上取整、其余按 MB（兆字节）保留一位小数。
// 评估证据页（execution/assessment.vue）另有三档带中文单位标注的可读格式，属不同展示形态，未并入。
export function formatBytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`
}
