// 标准导入写操作的按人授权（M1（里程碑 1，检查单）工单 03）：上传、保存修正、处置残余、确认、批量确认、发布、交叉校验的
// 按钮只对持有 standard.import.write 权限的人显示，页面顶部给没有权限的人一句说明；
// 服务端校验不依赖按钮是否显示（requirePermission 在接口层把关）。
// 标准导入页与人工校核台共用这一份（循工单 02 的 archive-download-permission.ts 先例收敛两页重复）；
// Nuxt 会自动导入 app/composables/ 下的导出。侧栏「标准导入」菜单本身不按权限隐藏（规格待用户裁定 D24）。
import { computed } from 'vue'
import { useAuthStore } from '~/stores/auth'

/** 没有标准导入写权限时的提示文案（两页共用一句） */
export const STANDARD_IMPORT_PERMISSION_HINT = '标准导入的上传、校核与发布需质量审计管理人员权限。'

/** 当前用户能否做标准导入的写操作（上传、校核、发布、交叉校验）：受控入口的显隐用；真正的校验在服务端 */
export function useStandardImportPermission() {
  const auth = useAuthStore()
  const canImportStandard = computed(() => auth.can('standard.import.write'))
  return { canImportStandard, hint: STANDARD_IMPORT_PERMISSION_HINT }
}
