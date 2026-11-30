// 整改责任人候选（问题草稿、确认单受控补充共用）：按责任部门取被审计单位人员（含下级组织的在用账号）。
// 部门里还没有账号时退回审计员名册并给出提示（不让必填的责任人卡住流程）；当前已选的人不在候选里时
// 补一条（如早先按名册选的审计员），避免选择框只显示一个数字。
import type { UnitPersonOption } from '~~/server/utils/user-service'

export interface PersonOption {
  id: number
  label: string
}

export function useUnitPeople(
  departmentId: () => number | null | undefined,
  current: () => { id: number | null | undefined; name?: string | null } = () => ({ id: null }),
) {
  const unitPeople = ref<PersonOption[]>([])
  const fallback = ref<PersonOption[]>([])
  const usingFallback = ref(false)
  const loading = ref(false)

  async function loadFallback() {
    if (fallback.value.length) return
    const roster = await $fetch<{ items: { id: number; displayName: string }[] }>('/api/roster/auditors')
    fallback.value = roster.items.map((r) => ({ id: r.id, label: `${r.displayName}（审计员）` }))
  }

  async function reload() {
    const id = departmentId()
    loading.value = true
    try {
      if (!id) {
        unitPeople.value = []
        usingFallback.value = false
        return
      }
      const res = await $fetch<{ items: UnitPersonOption[] }>('/api/roster/unit-people', { query: { departmentId: id } })
      unitPeople.value = res.items.map((p) => ({ id: p.id, label: p.jobTitle ? `${p.displayName}（${p.jobTitle}）` : p.displayName }))
      usingFallback.value = unitPeople.value.length === 0
      if (usingFallback.value) await loadFallback()
    } catch {
      // 取不到部门人员时同样退回名册，不阻断填写
      usingFallback.value = true
      await loadFallback().catch(() => undefined)
    } finally {
      loading.value = false
    }
  }

  watch(departmentId, () => { void reload() }, { immediate: true })

  const options = computed<PersonOption[]>(() => {
    const list = usingFallback.value ? fallback.value : unitPeople.value
    const cur = current()
    if (cur.id && !list.some((o) => o.id === cur.id)) {
      return [{ id: cur.id, label: cur.name ? `${cur.name}（当前）` : `用户 ${cur.id}（当前）` }, ...list]
    }
    return list
  })

  /** 退回名册时给页面显示的提示（部门未选时为空） */
  const hint = computed(() => (usingFallback.value && departmentId()
    ? '责任部门还没有登记人员账号，暂从审计员名册选择；建议由系统管理员补登被审计单位人员后改选。'
    : ''))

  return { options, hint, loading, reload }
}
