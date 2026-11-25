// 批次原件下载的按人授权（M1（里程碑 1）工单 02）：链接只对持有 standard.archive.download 权限的人显示，
// 服务端校验不依赖链接是否显示（requirePermission 在接口层把关）。
// 标准导入页与人工校核台共用这一份（R08 规范轴建议 2 的收敛：原先两页各自重复同样的
// computed（计算属性）、注释与提示文案）；Nuxt 会自动导入 app/composables/ 下的导出。
import { computed } from 'vue'
import { useAuthStore } from '~/stores/auth'

/** 没有下载权限时的提示文案（两页共用一句） */
export const ARCHIVE_DOWNLOAD_PERMISSION_HINT = '下载批次原件需质量审计管理人员权限。'

/** 当前用户能否下载批次原件：受控入口的显隐用；真正的校验在服务端 */
export function useArchiveDownloadPermission() {
  const auth = useAuthStore()
  const canDownloadArchive = computed(() => auth.can('standard.archive.download'))
  return { canDownloadArchive, hint: ARCHIVE_DOWNLOAD_PERMISSION_HINT }
}
