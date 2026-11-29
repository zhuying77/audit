<script setup lang="ts">
// 审计报告管理页（M4（里程碑 4，报告）工单 05，AR（审计报告）——任务审计报告台账）：
// - 可起草任务区：in_progress（进行中）/completed（已完成）任务清单与其报告现状，逐行「起草报告」
//   进起草向导（选 task〔任务〕类已发布模板、语言默认 zh〔中文〕——D6 起草开放任务组长）；
// - 台账区：任务维度列出各修订（编号〔＝name 列的取号〕、状态、办结信息、采用/问题/未实施计数与
//   已办结源比对提示条——源变化提示新修订，不改写内容）；
// - 编辑/预览抽屉：预填（任务与条目信息、已实施范围〔各实例与状态〕、检查统计〔M2〔里程碑 2，计划与
//   执行〕完成率口径〕、关联问题、未实施范围独立区块——AR-02「不能把未实施范围表述为已完成」）、
//   四章正文（审计概况/质量评价/执行情况/后续关注事项——AR-01 人工补充，保存带乐观锁）、逐条采用行
//   （entry_key＝评估标识，不按条款去重）与审批历史（业务事件时间线）；
// - 重新汇总（AR-03）：差异预览 → 确认应用两步（正文与补充说明不提示不覆盖）；
// - 流程（AR-02）：提交审核（under_review〔审核中〕＋流程快照＋站内通知）、审核办理（通过即办结——
//   签署留痕；退回意见必填）。
// 受控操作按权限显示（起草/编辑/提交需 report.write 或任务组长；审核与办结需 report.review）；
// 服务端校验不依赖按钮显隐。
import type {
  ArReportDetail, ArReportListRow, ArDraftableTask, ArRefreshDiff, ArEntryDetail,
} from '~~/server/utils/ar-report-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '审计报告管理' })

const auth = useAuthStore()
/** AR（审计报告）起草与提交权（report.write——另开放任务组长：接口层先判任务角色再查码，页面无从判定只按码显示） */
const canWrite = computed(() => auth.can('report.write'))
/** AR（审计报告）审核与办结权（report.review——流程节点权限，归质量审计管理人员，D1） */
const canReview = computed(() => auth.can('report.review'))
/** 报告文件导出权（report.export——质量审计管理人员与管理层/查询人员持有，D3） */
const canExport = computed(() => auth.can('report.export'))

// ---------- 文档导出（工单 06：Word〔微软文字处理格式〕/PDF〔便携文档格式〕生成→受控下载） ----------

const exporting = ref<'word' | 'pdf' | null>(null)
async function exportReport(format: 'word' | 'pdf') {
  if (!detail.value) return
  exporting.value = format
  try {
    const res = await $fetch<{ fileId: number; fileName: string }>(`/api/reports/ar/${detail.value.report.id}/export`, {
      method: 'POST',
      body: { format },
    })
    ElMessage.success(`已生成「${res.fileName}」，开始下载`)
    window.open(`/api/reports/files/${res.fileId}`, '_blank') // 受控下载（对象归属校验＋下载留痕）
  } catch (err) {
    ElMessage.error(errorReason(err, '导出失败，请稍后重试'))
  } finally {
    exporting.value = null
  }
}

// ---------- 台账与可起草任务 ----------

const reports = ref<ArReportListRow[]>([])
const draftableTasks = ref<ArDraftableTask[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)

async function loadRows() {
  loading.value = true
  try {
    const res = await $fetch<{ reports: ArReportListRow[]; draftableTasks: ArDraftableTask[] }>('/api/reports/ar')
    reports.value = res.reports
    draftableTasks.value = res.draftableTasks
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '审计报告台账加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

onMounted(loadRows)

const languageText = (lang: string) => (lang === 'zh' ? '中文' : '英文')
const statusTagType = (row: ArReportListRow) =>
  row.status === 'final' ? 'success' : row.status === 'under_review' ? 'warning' : row.status === 'returned' ? 'danger' : row.isCurrentDraft ? 'primary' : 'info'
/** 任务最新一份报告的状态提示（起草向导前置说明——审核中/已退回不可新建修订） */
const latestStatusText = (status: string | null) =>
  status === null ? '尚未起草'
  : status === 'under_review' ? '审核中（待办结或退回后再新建修订）'
  : status === 'returned' ? '已退回（沿同一修订修改重提）'
  : status === 'final' ? '已办结（可新建修订）'
  : status === 'draft' ? '草稿中'
  : status

// ---------- 起草向导（AR-01） ----------

const wizardOpen = ref(false)
const wizardSaving = ref(false)
/** 起草可选模板：task（任务）类且已发布的修订（列表接口按编码汇总——取已发布修订标识） */
const templateOptions = ref<{ id: number; code: string; name: string }[]>([])
const wizard = reactive({
  taskId: null as number | null,
  templateId: null as number | null,
  language: 'zh' as 'zh' | 'en',
})

async function loadTemplateOptions() {
  try {
    const res = await $fetch<{ items: { id: number; code: string; name: string; reportType: string; publishedRevisionId: number | null }[] }>('/api/reports/templates', { query: { size: 100 } })
    templateOptions.value = res.items
      .filter((t) => t.reportType === 'task' && t.publishedRevisionId !== null)
      .map((t) => ({ id: t.publishedRevisionId as number, code: t.code, name: t.name }))
  } catch {
    templateOptions.value = []
  }
}

function openWizard(task?: ArDraftableTask) {
  wizard.taskId = task?.taskId ?? draftableTasks.value[0]?.taskId ?? null
  wizard.templateId = null
  wizard.language = 'zh'
  wizardOpen.value = true
  if (!templateOptions.value.length) loadTemplateOptions()
}

async function submitWizard() {
  if (wizard.taskId === null) {
    ElMessage.warning('请选择要起草报告的任务（限进行中/已完成）')
    return
  }
  if (wizard.templateId === null) {
    ElMessage.warning('请选择已发布的 task（任务报告）模板')
    return
  }
  wizardSaving.value = true
  try {
    const created = await $fetch<{ reportId: number; revisionNo: number; number: string; stats: { numerator: number; denominator: number; rateLabel: string } }>('/api/reports/ar', {
      method: 'POST',
      body: { taskId: wizard.taskId, templateId: wizard.templateId, language: wizard.language },
    })
    ElMessage.success(`已起草第 ${created.revisionNo} 修订（编号 ${created.number}）：检查完成 ${created.stats.numerator}/${created.stats.denominator}（${created.stats.rateLabel}）`)
    wizardOpen.value = false
    await loadRows()
    await openEditor({ id: created.reportId } as ArReportListRow)
  } catch (err) {
    ElMessage.error(errorReason(err, '起草失败，请稍后重试'))
  } finally {
    wizardSaving.value = false
  }
}

// ---------- 编辑/预览抽屉（预填＋四章正文＋采用行＋审批历史） ----------

const editorOpen = ref(false)
const editorTab = ref('prefill')
const detail = ref<ArReportDetail | null>(null)
const editorLoading = ref(false)

/** 是否可编辑（当前修订且 draft〔草稿〕/returned〔已退回〕——审核中/已办结/历史只读） */
const editable = computed(() => detail.value?.report.editable === true)

async function openEditor(row: { id: number }) {
  editorOpen.value = true
  editorLoading.value = true
  editorTab.value = 'prefill'
  detail.value = null
  try {
    const res = await $fetch<ArReportDetail>(`/api/reports/ar/${row.id}`)
    detail.value = res
    bodyForm.overviewText = res.body.overviewText ?? ''
    bodyForm.qualityText = res.body.qualityText ?? ''
    bodyForm.executionText = res.body.executionText ?? ''
    bodyForm.followUpText = res.body.followUpText ?? ''
  } catch (err) {
    ElMessage.error(errorReason(err, '报告装载失败，请稍后重试'))
    editorOpen.value = false
  } finally {
    editorLoading.value = false
  }
}

async function reloadEditor() {
  if (detail.value === null) return
  const id = detail.value.report.id
  await openEditor({ id })
  await loadRows()
}

// ---------- 四章正文（AR-01：保存带乐观锁） ----------

const bodySaving = ref(false)
const bodyForm = reactive({
  overviewText: '',
  qualityText: '',
  executionText: '',
  followUpText: '',
})

async function saveBody() {
  if (detail.value === null) return
  bodySaving.value = true
  try {
    const res = await $fetch<{ updatedRevision: number }>(`/api/reports/ar/${detail.value.report.id}/body`, {
      method: 'PUT',
      body: {
        updatedRevision: detail.value.report.updatedRevision,
        overviewText: bodyForm.overviewText || null,
        qualityText: bodyForm.qualityText || null,
        executionText: bodyForm.executionText || null,
        followUpText: bodyForm.followUpText || null,
      },
    })
    ElMessage.success(`正文已保存（第 ${res.updatedRevision} 版）`)
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存正文失败，请稍后重试'))
  } finally {
    bodySaving.value = false
  }
}

// ---------- 重新汇总（AR-03：差异预览 → 确认应用两步；正文与补充说明不提示不覆盖） ----------

const diffOpen = ref(false)
const diff = ref<ArRefreshDiff | null>(null)
const diffLoading = ref(false)
const applying = ref(false)

async function openRefreshDiff() {
  if (detail.value === null) return
  diffLoading.value = true
  diff.value = null
  try {
    diff.value = await $fetch<ArRefreshDiff>(`/api/reports/ar/${detail.value.report.id}/refresh`)
    diffOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '重新汇总差异计算失败，请稍后重试'))
  } finally {
    diffLoading.value = false
  }
}

const diffEmpty = computed(() => {
  const d = diff.value
  if (!d) return true
  return d.executionChanges.length === 0 && d.addedExecutions.length === 0 && d.removedExecutions.length === 0
    && d.conclusionChanges.length === 0 && d.issueChanges.length === 0
    && d.unimplementedChanges.added.length === 0 && d.unimplementedChanges.removed.length === 0
    && JSON.stringify(d.stats.before) === JSON.stringify(d.stats.after)
})

async function applyRefresh() {
  if (detail.value === null) return
  applying.value = true
  try {
    const res = await $fetch<{ updatedRevision: number }>(`/api/reports/ar/${detail.value.report.id}/refresh`, { method: 'POST' })
    ElMessage.success(`已应用重新汇总（第 ${res.updatedRevision} 版）——四章正文原样保留`)
    diffOpen.value = false
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '应用重新汇总失败，请稍后重试'))
  } finally {
    applying.value = false
  }
}

// ---------- 流程（AR-02：提交审核 → 审核办理） ----------

const submitting = ref(false)

async function submitReview() {
  if (detail.value === null) return
  try {
    await ElMessageBox.confirm(
      '提交后报告转「审核中」，持 report.review（AR〔审计报告〕审核与办结）权限者办理；审核退回后可修改重提。',
      '提交审核',
      { type: 'info', confirmButtonText: '提交审核', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    await $fetch(`/api/reports/ar/${detail.value.report.id}/submit`, { method: 'POST' })
    ElMessage.success('已提交审核（审核人已收到站内通知）')
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '提交审核失败，请稍后重试'))
  } finally {
    submitting.value = false
  }
}

const reviewOpen = ref(false)
const reviewForm = reactive({ decision: 'pass' as 'pass' | 'return', comment: '' })
const reviewing = ref(false)

function openReview() {
  reviewForm.decision = 'pass'
  reviewForm.comment = ''
  reviewOpen.value = true
}

async function submitReviewDecision() {
  if (detail.value === null) return
  if (reviewForm.decision === 'return' && !reviewForm.comment.trim()) {
    ElMessage.warning('退回必须填写审核意见')
    return
  }
  reviewing.value = true
  try {
    const res = await $fetch<{ status: string; previousFinalRevisionNo: number | null; signedSnapshot: { finalizedAt: string } | null }>(`/api/reports/ar/${detail.value.report.id}/review`, {
      method: 'POST',
      body: { decision: reviewForm.decision, comment: reviewForm.comment.trim() || null },
    })
    ElMessage.success(res.status === 'final'
      ? `审核通过并办结（签署留痕${res.previousFinalRevisionNo !== null ? `；原第 ${res.previousFinalRevisionNo} 修订已转历史` : ''}）`
      : '已退回（起草人可修改后重提）')
    reviewOpen.value = false
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '审核办理失败，请稍后重试'))
  } finally {
    reviewing.value = false
  }
}

// ---------- 展示小助手 ----------

const conclusionTagType = (label: string | null) => {
  if (label === null) return 'info'
  if (label.includes('不符合') || label.includes('未落实')) return 'danger'
  if (label === '不适用') return 'warning'
  return 'success'
}
const eventTagType = (action: string) =>
  action === 'finalized' ? 'success' : action === 'returned' ? 'danger' : action === 'submitted' ? 'warning' : 'info'
</script>

<template>
  <div class="ar-page">
    <!-- 工作台/通知中心直达进入时的回程条（无 returnUrl 参数时不渲染——M4（里程碑 4，报告）工单 07，PORTAL-04） -->
    <PortalReturnBar />
    <h2>审计报告管理</h2>
    <!-- 页头说明：任务维度报告与 CR（符合性报告）的区别（AR-01/02、设计 4「两类报告不同去重方式」） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="任务审计报告按单次任务起草：自动预填计划背景、已实施范围、检查统计与关联问题，未实施范围单独列示（不表述为已完成）。"
      description="起草后补四章正文（审计概况、质量评价、执行情况、后续关注事项）提交审核：通过即办结（签署留痕），退回可修改重提；每任务仅一份有效修订，已办结后新修订递增、原办结版转历史。采用行按评估标识保留各执行位置（不按条款去重）。" />

    <!-- 可起草任务区（AR-01：任务选择起草向导） -->
    <div class="pane-title-row">
      <span class="pane-title">可起草任务（进行中 / 已完成）</span>
      <el-button v-if="canWrite" type="primary" size="small" @click="openWizard()">起草报告</el-button>
      <span v-else class="muted">起草需 report.write 权限或为该任务的审计组长（任务角色）。</span>
    </div>
    <div class="table-pane">
      <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
      <el-skeleton v-else-if="loading" :rows="3" animated class="pad" />
      <el-table v-else :data="draftableTasks" border size="small" empty-text="没有进行中/已完成的任务——先在月度执行计划里排期下发并推进任务">
        <el-table-column label="任务编号" width="130">
          <template #default="{ row }">{{ (row as ArDraftableTask).taskCode }}</template>
        </el-table-column>
        <el-table-column label="任务名称" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as ArDraftableTask).taskName }}</template>
        </el-table-column>
        <el-table-column label="被审计单位" min-width="130" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as ArDraftableTask).unitName }}</template>
        </el-table-column>
        <el-table-column label="审计类型" width="90">
          <template #default="{ row }">{{ (row as ArDraftableTask).auditType }}</template>
        </el-table-column>
        <el-table-column label="任务状态" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="(row as ArDraftableTask).status === 'completed' ? 'success' : 'primary'">
              {{ (row as ArDraftableTask).statusLabel }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="报告现状" min-width="220">
          <template #default="{ row }">
            {{ (row as ArDraftableTask).reportCount > 0 ? `已起草 ${(row as ArDraftableTask).reportCount} 份修订——${latestStatusText((row as ArDraftableTask).latestStatus)}` : latestStatusText(null) }}
          </template>
        </el-table-column>
        <el-table-column v-if="canWrite" label="操作" width="110" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openWizard(row as ArDraftableTask)">起草报告</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 台账区（任务维度） -->
    <div class="pane-title-row">
      <span class="pane-title">审计报告台账</span>
    </div>
    <div class="table-pane reports-pane">
      <el-table v-if="!loading && !loadError" :data="reports" border size="small" height="100%" empty-text="还没有审计报告——对进行中/已完成的任务起草第一份">
        <el-table-column label="任务" width="160">
          <template #default="{ row }">
            {{ (row as ArReportListRow).taskCode }}
            <span class="muted">（{{ (row as ArReportListRow).taskName }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="修订" width="70">
          <template #default="{ row }">第 {{ (row as ArReportListRow).revisionNo }} 修订</template>
        </el-table-column>
        <el-table-column label="报告编号（名称）" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as ArReportListRow).number }}</template>
        </el-table-column>
        <el-table-column label="语言" width="60">
          <template #default="{ row }">{{ languageText((row as ArReportListRow).language) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="140">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTagType(row as ArReportListRow)">{{ (row as ArReportListRow).statusLabel }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="源比对" width="90">
          <template #default="{ row }">
            <!-- 已办结行现算指纹比对（AR-03 提示条）：源变化提示新修订，不改写内容 -->
            <el-tag v-if="(row as ArReportListRow).sourceChanged === true" size="small" type="danger">源已变化</el-tag>
            <span v-else-if="(row as ArReportListRow).sourceChanged === false" class="muted">一致</span>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="采用/问题/未实施" width="120">
          <template #default="{ row }">
            {{ (row as ArReportListRow).entryCount }} / {{ (row as ArReportListRow).issueCount }} / {{ (row as ArReportListRow).unimplementedCount }}
          </template>
        </el-table-column>
        <el-table-column label="起草" width="150">
          <template #default="{ row }">
            {{ formatChinaTime((row as ArReportListRow).createdAt) }}
            <span class="muted">（{{ (row as ArReportListRow).createdByName ?? '—' }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="办结" width="150">
          <template #default="{ row }">
            <template v-if="(row as ArReportListRow).finalizedAt !== null">
              {{ formatChinaTime(String((row as ArReportListRow).finalizedAt)) }}
              <span class="muted">（{{ (row as ArReportListRow).finalizedByName ?? '—' }}）</span>
            </template>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="110" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditor(row as ArReportListRow)">
              {{ (row as ArReportListRow).isCurrentDraft ? '编辑 / 预览' : '查看' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 起草向导（AR-01） -->
    <el-dialog v-model="wizardOpen" title="起草审计报告（AR〔审计报告〕）" width="620px" :close-on-click-modal="false">
      <el-form label-width="120px">
        <el-form-item label="任务" required>
          <el-select v-model="wizard.taskId" placeholder="限进行中（in_progress）/已完成（completed）的任务" style="width: 100%">
            <el-option v-for="t in draftableTasks" :key="t.taskId" :value="t.taskId"
              :label="`${t.taskCode}（${t.taskName}，${t.unitName}，${t.statusLabel}${t.reportCount > 0 ? `，已起草 ${t.reportCount} 份` : ''}）`" />
          </el-select>
          <p class="muted form-hint">编号在创建时按编号规则取号（年月＋审计类型＋AR〔审计报告〕＋单位＋序号），写报告名称列。</p>
        </el-form-item>
        <el-form-item label="报告模板" required>
          <el-select v-model="wizard.templateId" placeholder="限已发布的 task（任务报告）模板" style="width: 100%">
            <el-option v-for="t in templateOptions" :key="t.id" :value="t.id" :label="`${t.code} ${t.name}`" />
          </el-select>
        </el-form-item>
        <el-form-item label="报告语言" required>
          <el-radio-group v-model="wizard.language">
            <el-radio value="zh">中文（zh）——默认</el-radio>
            <el-radio value="en">英文（en）</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="wizardOpen = false">取消</el-button>
        <el-button type="primary" :loading="wizardSaving" @click="submitWizard">起草并打开编辑</el-button>
      </template>
    </el-dialog>

    <!-- 编辑/预览抽屉 -->
    <el-drawer v-model="editorOpen" size="76%" :with-header="true" class="ar-editor"
      :title="detail ? `${detail.report.number}（${detail.report.taskCode} 第 ${detail.report.revisionNo} 修订 · ${detail.report.statusLabel}）` : '报告'">
      <div v-if="editorLoading" class="pad"><el-skeleton :rows="8" animated /></div>
      <template v-else-if="detail">
        <div class="editor-toolbar">
          <el-alert v-if="!editable && detail.report.status === 'under_review'" type="info" :closable="false"
            title="本修订审核中——待审核办结或退回（退回后可修改重提）。" />
          <el-alert v-else-if="!editable" type="info" :closable="false"
            title="本修订只读（已办结／历史／已被新修订替代）——办结内容冻结，源数据变化请新建修订。" />
          <!-- 源变化提示条（AR-03：已办结形态打开时现算指纹比对） -->
          <el-alert v-if="detail.report.sourceChange?.changed === true" type="warning" :closable="false"
            :title="detail.report.sourceChange.note ?? '源数据已变化，需新修订体现'" />
          <div class="toolbar-actions">
            <el-tag v-if="detail.report.status === 'final'" type="success" size="small">有效修订 R{{ detail.report.revisionNo }}（第 {{ detail.report.revisionNo }} 修订，已办结）</el-tag>
            <el-tag v-else-if="detail.report.status === 'historical'" type="info" size="small">历史修订 R{{ detail.report.revisionNo }}（第 {{ detail.report.revisionNo }} 修订）</el-tag>
            <el-button v-if="editable" type="warning" size="small" :loading="diffLoading" @click="openRefreshDiff">重新汇总</el-button>
            <el-button v-if="editable" type="primary" size="small" :loading="submitting" @click="submitReview">提交审核</el-button>
            <el-button v-if="detail.report.status === 'under_review' && canReview" type="success" size="small" @click="openReview">审核办理</el-button>
            <span v-if="detail.report.status === 'under_review' && !canReview" class="muted">审核与办结需 report.review 权限。</span>
            <!-- 文档导出（工单 06）：Word（微软文字处理格式）/PDF（便携文档格式）生成→受控下载；审核中/已退回的修订服务端拒（待办结或修改重提） -->
            <template v-if="canExport">
              <el-button size="small" :loading="exporting === 'word'" @click="exportReport('word')">导出 Word（微软文字处理格式）</el-button>
              <el-button size="small" :loading="exporting === 'pdf'" @click="exportReport('pdf')">导出 PDF（便携文档格式）</el-button>
            </template>
            <span v-else class="muted">导出需 report.export 权限。</span>
            <span class="muted">问题状态取数时间 {{ formatChinaTime(detail.report.issueStateCapturedAt) }}</span>
          </div>
        </div>
        <el-tabs v-model="editorTab" class="editor-tabs">
          <!-- 预填与采用行 -->
          <el-tab-pane label="预填与采用行" name="prefill">
            <div class="preview-section">
              <h4 class="section-title">任务与条目信息</h4>
              <el-descriptions :column="2" border size="small">
                <el-descriptions-item label="任务">{{ detail.prefill.task.taskCode }}（{{ detail.prefill.task.taskName }}，{{ detail.prefill.task.statusLabel }}）</el-descriptions-item>
                <el-descriptions-item label="组长">{{ detail.prefill.task.leaderName ?? '—' }}</el-descriptions-item>
                <el-descriptions-item label="计划条目">{{ detail.prefill.entry.entryCode }}（{{ detail.prefill.entry.entryName }}）</el-descriptions-item>
                <el-descriptions-item label="审计类型">{{ detail.prefill.entry.auditType }}</el-descriptions-item>
                <el-descriptions-item label="被审计单位">{{ detail.prefill.entry.unitName }}（{{ detail.prefill.entry.unitCode }}）</el-descriptions-item>
                <el-descriptions-item label="专业范围">{{ detail.prefill.entry.disciplineNames.join('、') || '—' }}</el-descriptions-item>
                <el-descriptions-item label="计划背景" :span="2">{{ detail.prefill.entry.background ?? '（条目未填计划背景）' }}</el-descriptions-item>
              </el-descriptions>
            </div>
            <div class="preview-section">
              <h4 class="section-title">已实施范围（各实例与状态）</h4>
              <el-table :data="detail.prefill.executions" border size="small" empty-text="该任务还没有下发实例">
                <el-table-column label="检查单" min-width="180">
                  <template #default="{ row }">{{ row.checklistCode }}（{{ row.checklistName }}）</template>
                </el-table-column>
                <el-table-column label="负责人" width="100">
                  <template #default="{ row }">{{ row.ownerName ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="状态" width="90">
                  <template #default="{ row }">
                    <el-tag size="small" :type="row.status === 'approved' ? 'success' : row.status === 'not_started' ? 'info' : 'warning'">{{ row.statusLabel }}</el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="计划执行日" width="110">
                  <template #default="{ row }">{{ row.scheduledDate ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="首次提交" width="160">
                  <template #default="{ row }">{{ row.firstSubmittedAt ? formatChinaTime(row.firstSubmittedAt) : '—（未提交）' }}</template>
                </el-table-column>
              </el-table>
            </div>
            <div class="preview-section">
              <h4 class="section-title">检查统计（完成率）</h4>
              <p>
                已完成 {{ detail.prefill.stats.numerator }} / 有效计划检查单 {{ detail.prefill.stats.denominator }}
                —— 完成率 <b>{{ detail.prefill.stats.rateLabel }}</b>
                <span class="muted">（口径＝M2〔里程碑 2，计划与执行〕完成率：提交即计完成、退回不扣减、重提不重复）</span>
              </p>
            </div>
            <!-- 未实施范围独立区块（AR-02：不能把未实施范围表述为已完成） -->
            <div class="preview-section unimplemented">
              <h4 class="section-title">未实施范围（单独列示——不计入已完成）</h4>
              <el-alert v-if="detail.prefill.unimplemented.length === 0" type="success" :closable="false" title="有效计划检查单已全部提交——无未实施范围。" />
              <el-table v-else :data="detail.prefill.unimplemented" border size="small">
                <el-table-column label="计划检查单" min-width="200">
                  <template #default="{ row }">{{ row.checklistCode ?? '—' }}{{ row.checklistName ? `（${row.checklistName}）` : '' }}</template>
                </el-table-column>
                <el-table-column label="实例状态" width="120">
                  <template #default="{ row }">{{ row.executionStatusLabel ?? '未下发实例' }}</template>
                </el-table-column>
              </el-table>
            </div>
            <div class="preview-section">
              <h4 class="section-title">关联问题（已入账，当前状态快照）</h4>
              <el-table :data="detail.prefill.issues" border size="small" empty-text="该任务没有已入账问题">
                <el-table-column label="问题编号" width="200" show-overflow-tooltip>
                  <template #default="{ row }">{{ row.number }}</template>
                </el-table-column>
                <el-table-column label="条款" width="120">
                  <template #default="{ row }">{{ row.displayNo ?? row.itemKey }}</template>
                </el-table-column>
                <el-table-column label="类别" width="90">
                  <template #default="{ row }">{{ row.categoryLabel ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="风险" width="80">
                  <template #default="{ row }">{{ row.riskLevel !== null ? `${row.riskLevel} 级` : '—' }}</template>
                </el-table-column>
                <el-table-column label="办理状态" width="100">
                  <template #default="{ row }">{{ row.statusLabel }}</template>
                </el-table-column>
                <el-table-column label="发现日期" width="110">
                  <template #default="{ row }">{{ row.discoveredOn }}</template>
                </el-table-column>
                <el-table-column label="完成期限" width="110">
                  <template #default="{ row }">{{ row.dueOn ?? '—' }}</template>
                </el-table-column>
              </el-table>
            </div>
            <div class="preview-section">
              <h4 class="section-title">逐条采用行（按评估标识保留各执行位置——不按条款去重）</h4>
              <el-table :data="detail.entries" border size="small" empty-text="还没有已提交执行位置的评估（未提交实例的检查项属未实施范围）">
                <el-table-column label="条款/检查项" min-width="140">
                  <template #default="{ row }">{{ (row as ArEntryDetail).source.displayNo }}</template>
                </el-table-column>
                <el-table-column label="检查单" width="120">
                  <template #default="{ row }">{{ (row as ArEntryDetail).source.checklistCode }}</template>
                </el-table-column>
                <el-table-column label="结论" width="130">
                  <template #default="{ row }">
                    <el-tag size="small" :type="conclusionTagType((row as ArEntryDetail).source.conclusionLabel)">
                      {{ (row as ArEntryDetail).source.conclusionLabel ?? '未评估' }}
                    </el-tag>
                  </template>
                </el-table-column>
                <el-table-column label="实际评估日" width="110">
                  <template #default="{ row }">{{ (row as ArEntryDetail).source.assessedOn ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="审计员" width="100">
                  <template #default="{ row }">{{ (row as ArEntryDetail).source.assigneeName ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="评估说明" min-width="180" show-overflow-tooltip>
                  <template #default="{ row }">{{ (row as ArEntryDetail).source.comment ?? '—' }}</template>
                </el-table-column>
                <el-table-column label="关联问题" width="90">
                  <template #default="{ row }">{{ (row as ArEntryDetail).relatedIssues.length > 0 ? (row as ArEntryDetail).relatedIssues.length : '—' }}</template>
                </el-table-column>
              </el-table>
            </div>
          </el-tab-pane>
          <!-- 四章正文 -->
          <el-tab-pane label="四章正文" name="body">
            <el-alert type="info" :closable="false" class="body-note"
              title="四章正文人工补充（审计概况、质量评价、执行情况、后续关注事项）——重新汇总不覆盖正文编辑。"
              description="保存带修订版本号（乐观锁）：内容被他人更新时保存被拒，请刷新后重试。" />
            <el-form label-width="110px" :disabled="!editable">
              <el-form-item label="审计概况">
                <el-input v-model="bodyForm.overviewText" type="textarea" :rows="5" maxlength="5000" show-word-limit :disabled="!editable" placeholder="审计依据、范围、时间与人员安排等" />
              </el-form-item>
              <el-form-item label="质量评价">
                <el-input v-model="bodyForm.qualityText" type="textarea" :rows="5" maxlength="5000" show-word-limit :disabled="!editable" placeholder="对被审计单位体系运行质量的总体评价" />
              </el-form-item>
              <el-form-item label="执行情况">
                <el-input v-model="bodyForm.executionText" type="textarea" :rows="5" maxlength="5000" show-word-limit :disabled="!editable" placeholder="检查实施情况、发现与统计说明" />
              </el-form-item>
              <el-form-item label="后续关注事项">
                <el-input v-model="bodyForm.followUpText" type="textarea" :rows="5" maxlength="5000" show-word-limit :disabled="!editable" placeholder="需持续关注的事项与建议" />
              </el-form-item>
            </el-form>
            <div v-if="editable" class="body-actions">
              <el-button type="primary" :loading="bodySaving" @click="saveBody">保存正文</el-button>
              <span class="muted">当前第 {{ detail.report.updatedRevision }} 版（保存后加一）</span>
            </div>
          </el-tab-pane>
          <!-- 审批历史 -->
          <el-tab-pane label="审批历史" name="events">
            <el-timeline>
              <el-timeline-item v-for="e in detail.events" :key="e.id" :timestamp="formatChinaTime(e.occurredAt)"
                :type="e.action === 'finalized' ? 'success' : e.action === 'returned' ? 'danger' : 'primary'">
                <b>{{ e.actionLabel }}</b>
                <span class="muted">（{{ e.actorName ?? '—' }}<template v-if="e.state === 'pending'">；待办：{{ e.assignedToName ?? '持审核权限者' }}</template>）</span>
                <p v-if="e.comment" class="event-comment">意见：{{ e.comment }}</p>
                <p v-if="e.action === 'finalized' && e.snapshot" class="muted event-comment">
                  签署留痕：{{ (e.snapshot as { finalizedBy: { displayName: string } }).finalizedBy.displayName }} 于 {{ formatChinaTime((e.snapshot as { finalizedAt: string }).finalizedAt) }} 办结，签署第 {{ (e.snapshot as { signedRevisionNo: number }).signedRevisionNo }} 修订内容
                </p>
              </el-timeline-item>
            </el-timeline>
          </el-tab-pane>
        </el-tabs>
      </template>
    </el-drawer>

    <!-- 重新汇总差异确认（AR-03：先提示变更影响、确认后应用） -->
    <el-dialog v-model="diffOpen" title="重新汇总：变更影响确认" width="680px" :close-on-click-modal="false">
      <template v-if="diff">
        <el-alert v-if="diffEmpty" type="success" :closable="false" title="预填与当前源数据一致——没有需要应用的变更。" />
        <template v-else>
          <el-descriptions :column="2" border size="small" class="diff-block">
            <el-descriptions-item label="检查统计">
              {{ diff.stats.before.numerator }}/{{ diff.stats.before.denominator }}（{{ diff.stats.before.rateLabel }}）→
              {{ diff.stats.after.numerator }}/{{ diff.stats.after.denominator }}（{{ diff.stats.after.rateLabel }}）
            </el-descriptions-item>
            <el-descriptions-item label="采用行">
              {{ diff.entryChanges.before.total }} 行 → {{ diff.entryChanges.after.total }} 行
            </el-descriptions-item>
          </el-descriptions>
          <p v-if="diff.addedExecutions.length" class="diff-line">新进采用行的执行位置：{{ diff.addedExecutions.length }} 个实例（此前未提交、本次已有提交记录）</p>
          <p v-if="diff.unimplementedChanges.removed.length" class="diff-line">退出未实施范围：{{ diff.unimplementedChanges.removed.length }} 张计划检查单</p>
          <p v-if="diff.unimplementedChanges.added.length" class="diff-line">新进未实施范围：{{ diff.unimplementedChanges.added.length }} 张计划检查单</p>
          <p v-if="diff.executionChanges.length" class="diff-line">
            实例状态变化 {{ diff.executionChanges.length }} 条（如 {{ diff.executionChanges[0]!.checklistCode }}：{{ diff.executionChanges[0]!.from }} → {{ diff.executionChanges[0]!.to }}）
          </p>
          <p v-if="diff.conclusionChanges.length" class="diff-line">
            评估结论变化 {{ diff.conclusionChanges.length }} 条（如 {{ diff.conclusionChanges[0]!.displayNo }}：{{ diff.conclusionChanges[0]!.fromLabel ?? '（缺口）' }} → {{ diff.conclusionChanges[0]!.toLabel ?? '（缺口）' }}）
          </p>
          <p v-if="diff.issueChanges.length" class="diff-line">
            关联问题变化 {{ diff.issueChanges.length }} 条（如 {{ diff.issueChanges[0]!.number }}：{{ diff.issueChanges[0]!.kind }}）
          </p>
          <el-alert type="info" :closable="false" title="确认后更新预填与采用行；四章正文原样保留（不提示不覆盖人工编辑）。" />
        </template>
      </template>
      <template #footer>
        <el-button @click="diffOpen = false">取消</el-button>
        <el-button type="primary" :loading="applying" :disabled="diffEmpty" @click="applyRefresh">确认应用</el-button>
      </template>
    </el-dialog>

    <!-- 审核办理（AR-02：通过即办结〔签署留痕〕/退回〔意见必填〕） -->
    <el-dialog v-model="reviewOpen" title="审核办理（通过即办结 / 退回）" width="560px" :close-on-click-modal="false">
      <el-form label-width="90px">
        <el-form-item label="审核决定" required>
          <el-radio-group v-model="reviewForm.decision">
            <el-radio value="pass">通过即办结（签署留痕：办结人、时间、所签内容修订）</el-radio>
            <el-radio value="return">退回（起草人修改后重提）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="reviewForm.decision === 'return' ? '退回意见' : '审核意见'">
          <el-input v-model="reviewForm.comment" type="textarea" :rows="4" maxlength="500" show-word-limit
            :placeholder="reviewForm.decision === 'return' ? '退回必填：说明需补充或修改的内容（记业务事件）' : '可选（记业务事件）'" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="reviewOpen = false">取消</el-button>
        <el-button :type="reviewForm.decision === 'pass' ? 'success' : 'warning'" :loading="reviewing" @click="submitReviewDecision">
          {{ reviewForm.decision === 'pass' ? '通过并办结' : '退回' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.ar-page { display: flex; flex-direction: column; gap: 10px; height: 100%; }
.head-note { flex: none; }
.pane-title-row { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
.pane-title { font-size: 14px; font-weight: 600; color: #303133; }
.table-pane {
  flex: none; min-height: 180px; max-height: 300px; overflow: hidden;
  border: 1px solid var(--audit-line); border-radius: 4px; background: #fff;
}
.reports-pane { flex: 1 1 auto; min-height: 220px; max-height: none; }
.pad { padding: 12px; }
.muted { color: #909399; font-size: 12px; }
.form-hint { margin: 4px 0 0; }
.range-sep { margin: 0 6px; }
.editor-toolbar { display: flex; flex-direction: column; gap: 8px; margin-bottom: 6px; }
.toolbar-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.editor-tabs { flex: 1; }
.preview-section { margin-bottom: 18px; }
.section-title { margin: 0 0 8px; font-size: 13px; color: #303133; border-left: 3px solid #006da6; padding-left: 8px; }
.unimplemented { border: 1px dashed var(--audit-line); border-radius: 4px; padding: 10px; background: #f7fafc; }
.body-note { margin-bottom: 12px; }
.body-actions { display: flex; align-items: center; gap: 10px; padding-left: 110px; }
.event-comment { margin: 4px 0 0; font-size: 12px; }
.diff-block { margin-bottom: 10px; }
.diff-line { margin: 4px 0; font-size: 13px; }
</style>
