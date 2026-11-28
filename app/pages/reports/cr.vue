<script setup lang="ts">
// CR（符合性报告）管理页（M4（里程碑 4，报告）工单 01 先落注册期维护区块＋CR 列表空态；CR 本体是工单 03）：
// - 注册期维护（CR-01）：列表（编码、名称、起止、状态、目标标准版本、专业范围、报告引用数）＋新建/编辑/转历史。
//   期间重叠校验在服务层（与既有各期含历史不重叠，撞期给可读原因）；已被报告引用后内容只读（纠错另建新期）。
// - CR 列表区块本票只放空态：汇编、编辑、定稿随工单 03/04 落地（占位如实说明，不放死链按钮）。
// 受控操作按权限显示（注册期维护需 report.template.manage）；服务端校验不依赖按钮显隐。
import type { PeriodListRow } from '~~/server/utils/registration-period-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: 'CR（符合性报告）管理' })

const auth = useAuthStore()
/** 注册期维护权（report.template.manage——注册期维护、报告模板管理与输出参数配置共用一码，D2） */
const canManage = computed(() => auth.can('report.template.manage'))

// ---------- 专业字典（显示名：分册码表中文名——页面不导入服务端代码，抄显示副本） ----------
// 适用专业候选（货运七专业——CAB（客舱）不适用）：服务端校验的候选集在 registration-period-service 的
// APPLICABLE_DISCIPLINES 定义一处，这里是页面的显示副本（写错编码服务端会拦）

const DISCIPLINE_NAMES: Record<string, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}
const APPLICABLE_DISCIPLINES = ['ORG', 'FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'] as const
const disciplineText = (codes: string[]) => codes.map((c) => DISCIPLINE_NAMES[c] ?? c).join('、') || '—'
const applicableOptions = APPLICABLE_DISCIPLINES.map((code) => ({ code, label: DISCIPLINE_NAMES[code] ?? code }))

// ---------- 注册期列表 ----------

const rows = ref<PeriodListRow[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)

async function loadRows() {
  loading.value = true
  try {
    const res = await $fetch<{ items: PeriodListRow[] }>('/api/reports/registration-periods')
    rows.value = res.items
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '注册期清单加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

onMounted(loadRows)

// ---------- 适用标准版本选项（限已发布——注册期只能对准已发布版本） ----------

const versionOptions = ref<{ id: number; code: string; name: string }[]>([])
onMounted(async () => {
  try {
    const res = await $fetch<{ items: { id: number; code: string; name: string }[] }>('/api/standard/versions')
    versionOptions.value = res.items
  } catch {
    versionOptions.value = [] // 版本清单加载失败不阻塞页面——新建对话框里会如实显示无选项
  }
})

// ---------- 新建 / 编辑对话框（共用表单；编辑时编码只读） ----------

const dialogOpen = ref(false)
const saving = ref(false)
const editingId = ref<number | null>(null)
const form = reactive({
  code: '',
  name: '',
  startsOn: '',
  endsOn: '',
  standardVersionId: null as number | null,
  disciplines: [...APPLICABLE_DISCIPLINES] as string[],
  companyInfoText: '{}',
})

function openCreate() {
  editingId.value = null
  form.code = ''
  form.name = ''
  form.startsOn = ''
  form.endsOn = ''
  form.standardVersionId = null
  form.disciplines = [...APPLICABLE_DISCIPLINES]
  form.companyInfoText = '{}'
  dialogOpen.value = true
}

function openEdit(row: PeriodListRow) {
  editingId.value = row.id
  form.code = row.code
  form.name = row.name
  form.startsOn = row.startsOn
  form.endsOn = row.endsOn
  form.standardVersionId = row.standardVersionId
  form.disciplines = [...row.disciplines]
  form.companyInfoText = JSON.stringify(row.companyInfo, null, 2)
  dialogOpen.value = true
}

async function save() {
  if (!form.code.trim() || !form.name.trim()) {
    ElMessage.warning('请填写注册期编码与名称')
    return
  }
  if (!form.startsOn || !form.endsOn) {
    ElMessage.warning('请选择起止日期')
    return
  }
  if (form.standardVersionId === null) {
    ElMessage.warning('请选择目标标准版本（限已发布版本）')
    return
  }
  let companyInfo: unknown
  try {
    companyInfo = form.companyInfoText.trim() ? JSON.parse(form.companyInfoText) : {}
  } catch {
    ElMessage.warning('公司信息不是合法的 JSON（JavaScript 对象表示法）')
    return
  }
  saving.value = true
  try {
    if (editingId.value === null) {
      await $fetch('/api/reports/registration-periods', {
        method: 'POST',
        body: {
          code: form.code, name: form.name, startsOn: form.startsOn, endsOn: form.endsOn,
          standardVersionId: form.standardVersionId, disciplines: form.disciplines, companyInfo,
        },
      })
      ElMessage.success(`注册期 ${form.code.trim()} 已创建`)
    } else {
      await $fetch(`/api/reports/registration-periods/${editingId.value}`, {
        method: 'PUT',
        body: {
          name: form.name, startsOn: form.startsOn, endsOn: form.endsOn,
          standardVersionId: form.standardVersionId, disciplines: form.disciplines, companyInfo,
        },
      })
      ElMessage.success('注册期已更新')
    }
    dialogOpen.value = false
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存注册期失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

/** 转历史（状态流转）：新期接续时旧期归档 */
async function archiveRow(row: PeriodListRow) {
  try {
    await ElMessageBox.confirm(
      `确定把注册期 ${row.code}（${row.name}）转为历史期吗？各注册期（含历史）的起止区间不得重叠，历史期只作追溯。`,
      '转历史',
      { type: 'info', confirmButtonText: '转历史', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  try {
    await $fetch(`/api/reports/registration-periods/${row.id}/archive`, { method: 'POST' })
    ElMessage.success(`注册期 ${row.code} 已转为历史期`)
    await loadRows()
  } catch (err) {
    ElMessage.error(errorReason(err, '转历史失败，请稍后重试'))
  }
}
</script>

<template>
  <div class="cr-page">
    <h2>CR（符合性报告）管理</h2>
    <!-- 页头说明：注册期与 CR 的关系（CR-01；RULE-09/10 已确认口径） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="CR（符合性报告）按注册期（二十四个月）跨任务汇编，每期仅一份有效修订。"
      description="先维护注册期（起止日期、目标标准版本、汇编范围、公司信息，各期不得重叠——含历史期）；汇编、预览编辑与定稿随后续工单落地。已被报告引用的注册期内容只读，纠错请另建新期。" />

    <!-- 注册期维护区块（本票范围） -->
    <div class="pane-title-row">
      <span class="pane-title">注册期维护</span>
      <el-button v-if="canManage" type="primary" size="small" @click="openCreate">新建注册期</el-button>
      <span v-else class="muted">维护注册期需质量审计管理人员权限。</span>
    </div>
    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-skeleton v-else-if="loading" :rows="4" animated class="pad" />
      <el-table v-else :data="rows" border size="small" height="100%" empty-text="还没有注册期——新建后才能汇编 CR（符合性报告）">
        <el-table-column label="序号" width="60" type="index" />
        <el-table-column label="编码" width="130">
          <template #default="{ row }">{{ (row as PeriodListRow).code }}</template>
        </el-table-column>
        <el-table-column label="名称" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as PeriodListRow).name }}</template>
        </el-table-column>
        <el-table-column label="起止日期" width="200">
          <template #default="{ row }">{{ (row as PeriodListRow).startsOn }} 至 {{ (row as PeriodListRow).endsOn }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="(row as PeriodListRow).status === 'active' ? 'success' : 'info'">
              {{ (row as PeriodListRow).status === 'active' ? '在用' : '历史' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="目标标准版本" width="130">
          <template #default="{ row }">{{ (row as PeriodListRow).standardVersionCode }}</template>
        </el-table-column>
        <el-table-column label="专业范围" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">{{ disciplineText((row as PeriodListRow).disciplines) }}</template>
        </el-table-column>
        <el-table-column label="报告引用" width="90">
          <template #default="{ row }">
            {{ (row as PeriodListRow).reportCount > 0 ? `${(row as PeriodListRow).reportCount} 份（只读）` : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="160">
          <template #default="{ row }">{{ formatChinaTime((row as PeriodListRow).updatedAt) }}</template>
        </el-table-column>
        <el-table-column v-if="canManage" label="操作" width="140" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :disabled="(row as PeriodListRow).reportCount > 0"
              @click="openEdit(row as PeriodListRow)">编辑</el-button>
            <el-button v-if="(row as PeriodListRow).status === 'active'" link type="warning"
              @click="archiveRow(row as PeriodListRow)">转历史</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- CR 列表区块（本票只放空态——汇编随工单 03 落地） -->
    <div class="pane-title-row">
      <span class="pane-title">CR（符合性报告）列表</span>
    </div>
    <div class="table-pane cr-list">
      <el-empty description="CR（符合性报告）汇编与定稿功能随后续工单落地（选注册期与模板→按有效评估逐条取数→预览编辑→定稿）；本页当前只承载注册期维护。" />
    </div>

    <!-- 新建 / 编辑注册期 -->
    <el-dialog v-model="dialogOpen" :title="editingId === null ? '新建注册期' : `编辑注册期 ${form.code}`" width="640px" :close-on-click-modal="false">
      <el-form label-width="130px">
        <el-form-item label="编码" required>
          <el-input v-model="form.code" maxlength="60" :disabled="editingId !== null" placeholder="如 RP-2026（编码唯一，创建后不可改）" />
        </el-form-item>
        <el-form-item label="名称" required>
          <el-input v-model="form.name" maxlength="100" show-word-limit placeholder="如 2026—2027 注册期（二十四个月周期）" />
        </el-form-item>
        <el-form-item label="起止日期" required>
          <el-date-picker v-model="form.startsOn" type="date" value-format="YYYY-MM-DD" placeholder="起始日期" />
          <span class="range-sep">至</span>
          <el-date-picker v-model="form.endsOn" type="date" value-format="YYYY-MM-DD" placeholder="截止日期（须晚于起始）" />
        </el-form-item>
        <el-form-item label="目标标准版本" required>
          <el-select v-model="form.standardVersionId" placeholder="限已发布版本" style="width: 100%">
            <el-option v-for="v in versionOptions" :key="v.id" :value="v.id" :label="`${v.code} ${v.name}`" />
          </el-select>
        </el-form-item>
        <el-form-item label="专业范围">
          <el-select v-model="form.disciplines" multiple placeholder="默认全部适用专业（可收窄）" style="width: 100%">
            <el-option v-for="d in applicableOptions" :key="d.code" :value="d.code" :label="d.label" />
          </el-select>
          <p class="muted form-hint">默认全部适用专业（货运七专业——CAB（客舱）不适用），可收窄；起止区间不得与既有各期（含历史）重叠。</p>
        </el-form-item>
        <el-form-item label="公司信息">
          <el-input v-model="form.companyInfoText" type="textarea" :rows="4" placeholder='JSON（JavaScript 对象表示法）对象，如 {"address": "...", "contact": "..."}' />
          <p class="muted form-hint">汇编时快照进报告封面的公司资料（正式编号、证书等属阶段待办，不预置键）。</p>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">{{ editingId === null ? '创建' : '保存' }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.cr-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 4px; }
.head-note { margin-bottom: 10px; flex: none; }
.pane-title-row { display: flex; align-items: center; gap: 12px; margin: 4px 0 8px; flex: none; }
.pane-title { font-size: 13px; font-weight: 600; color: #303133; }
.table-pane { flex: none; min-height: 180px; max-height: 340px; display: flex; flex-direction: column; margin-bottom: 12px; }
.cr-list { min-height: 140px; max-height: 200px; }
.muted { color: #909399; font-size: 12px; }
.form-hint { margin: 2px 0 0; }
.range-sep { margin: 0 8px; color: #606266; }
.pad { padding: 12px; }
</style>
