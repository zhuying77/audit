<script setup lang="ts">
// CR（符合性报告）管理页（M4（里程碑 4，报告）工单 01 注册期维护区块＋工单 03 CR（符合性报告）本体）：
// - 注册期维护（CR-01，工单 01 已落）：列表＋新建/编辑/转历史；期间重叠校验在服务层；
//   已被报告引用后内容只读（纠错另建新期）。
// - CR（符合性报告）列表（工单 03）：按注册期＋修订号列出各修订（当前草稿／已废弃草稿／有效／历史标识）
//   与采用/缺口计数；「汇编新报告」向导（选注册期/模板/语言〔默认 en（英文）——D4〕/统计截止日〔默认今天〕/名称，
//   模板适用版本与注册期目标版本不一致给提示、不拦截——判定在工单 01 模板服务，经 assembly-hint 接口取回）。
// - 编辑/预览抽屉（L3〔三级〕页签承载）：八章节照模板快照渲染（CR-09）、逐条 ISARP（IOSA 标准与建议措施）
//   表＋候选下钻弹窗（CR-03/07——轨迹含排除原因）、正文编辑区（CR-10——声明/运行概况/公司资料/机队/逐条
//   补充说明/套用当前输出参数；评估源字段只读，修正回来源办理）、刷新取数差异确认对话框（CR-11——
//   先提示变更影响、确认后应用；正文与补充说明不提示不覆盖）。
// 受控操作按权限显示（汇编、编辑、刷新需 report.write）；服务端校验不依赖按钮显隐。
import { companyDisplayLines, hasCompanyName } from '#shared/utils/company-info'
import type { PeriodListRow } from '~~/server/utils/registration-period-service'
import type {
  CrPreview, CrPreviewEntry, CrRefreshDiff, CrReportDetail, CrReportListRow, CrRosterRow,
} from '~~/server/utils/cr-report-service'
import type { CrTargetSelection } from '~~/server/utils/cr-selection-engine'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime, todayInChina } from '~/utils/china-time'

useHead({ title: 'CR（符合性报告）管理' })

const auth = useAuthStore()
/** 注册期维护权（report.template.manage——注册期维护、报告模板管理与输出参数配置共用一码，D2） */
const canManage = computed(() => auth.can('report.template.manage'))
/** CR（符合性报告）汇编与草稿编辑权（report.write——汇编、正文保存、刷新取数） */
const canWrite = computed(() => auth.can('report.write'))
/** CR（符合性报告）定稿权（report.finalize——归质量审计管理人员，D2） */
const canFinalize = computed(() => auth.can('report.finalize'))
/** 报告文件导出权（report.export——质量审计管理人员与管理层/查询人员持有，D3） */
const canExport = computed(() => auth.can('report.export'))

// ---------- 文档导出（工单 06：Word〔微软文字处理格式〕/PDF〔便携文档格式〕生成→受控下载） ----------

const exporting = ref<'word' | 'pdf' | null>(null)
async function exportReport(format: 'word' | 'pdf') {
  if (!detail.value) return
  exporting.value = format
  try {
    const res = await $fetch<{ fileId: number; fileName: string }>(`/api/reports/cr/${detail.value.report.id}/export`, {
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

// ---------- 专业字典（显示名：分册码表中文名——页面不导入服务端代码，抄显示副本） ----------

const DISCIPLINE_NAMES: Record<string, string> = {
  ORG: '组织与管理', FLT: '飞行', DSP: '签派', CAB: '客舱',
  MNT: '维修', GRH: '地面保障', CGO: '货运', SEC: '安保',
}
const APPLICABLE_DISCIPLINES = ['ORG', 'FLT', 'DSP', 'MNT', 'GRH', 'CGO', 'SEC'] as const
const disciplineText = (codes: string[]) => codes.map((c) => DISCIPLINE_NAMES[c] ?? c).join('、') || '—'
const applicableOptions = APPLICABLE_DISCIPLINES.map((code) => ({ code, label: DISCIPLINE_NAMES[code] ?? code }))

// ---------- 注册期列表（工单 01 区块） ----------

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

// ---------- 新建 / 编辑注册期对话框（共用表单；编辑时编码只读） ----------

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
  companyInfo: {} as Record<string, unknown>,
})

function openCreate() {
  editingId.value = null
  form.code = ''
  form.name = ''
  form.startsOn = ''
  form.endsOn = ''
  form.standardVersionId = null
  form.disciplines = [...APPLICABLE_DISCIPLINES]
  form.companyInfo = {}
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
  form.companyInfo = { ...row.companyInfo }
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
  const companyInfo = form.companyInfo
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

// ---------- CR（符合性报告）列表（工单 03 本体） ----------

const reports = ref<CrReportListRow[]>([])
const reportsLoading = ref(true)
const reportsError = ref<string | null>(null)

async function loadReports() {
  reportsLoading.value = true
  try {
    const res = await $fetch<CrReportListRow[]>('/api/reports/cr')
    reports.value = res
    reportsError.value = null
  } catch (err) {
    reportsError.value = errorReason(err, 'CR（符合性报告）清单加载失败，请稍后重试')
  } finally {
    reportsLoading.value = false
  }
}

onMounted(loadReports)

const languageText = (lang: string) => (lang === 'zh' ? '中文' : '英文')
/** 页头概况卡（原型 m6（符合性报告）的统计卡）：取最近一份报告所在注册期——当前有效修订、最新修订的条款/采用/缺口、在编草稿 */
const summary = computed(() => {
  if (!reports.value.length) return null
  const latest = [...reports.value].sort((a, z) => z.id - a.id)[0]!
  const same = reports.value.filter((r) => r.periodId === latest.periodId)
  const final = same.find((r) => r.status === 'final') ?? null
  const draft = same.find((r) => r.status === 'draft') ?? null
  const base = draft ?? final ?? latest
  return {
    periodCode: latest.periodCode,
    entryCount: base.entryCount,
    adoptedCount: base.adoptedCount,
    gapCount: base.gapCount,
    coverage: base.entryCount ? `${Math.round((base.adoptedCount / base.entryCount) * 100)}%` : '—',
    baseLabel: `第 ${base.revisionNo} 修订（${base.statusLabel}）`,
    finalLabel: final ? `第 ${final.revisionNo} 修订` : '尚未定稿',
    draftLabel: draft ? `第 ${draft.revisionNo} 修订编辑中` : '无',
  }
})

const statusTagType = (row: CrReportListRow) =>
  row.status === 'final' ? 'success' : row.isCurrentDraft ? 'primary' : 'info'

// ---------- 汇编向导（创建草稿——CR-01） ----------

const wizardOpen = ref(false)
const wizardSaving = ref(false)
/** 汇编可选模板：conformance（符合性报告）且已发布的修订（列表接口按编码汇总——取已发布修订标识） */
const templateOptions = ref<{ id: number; code: string; name: string; applicableStandardVersionCode: string | null }[]>([])
const wizard = reactive({
  periodId: null as number | null,
  templateId: null as number | null,
  language: 'en' as 'zh' | 'en',
  cutoffOn: todayInChina(),
  name: '',
})
/** 模板适用版本与注册期目标版本不一致的提示（null＝无；不拦截——判定在工单 01 模板服务） */
const wizardHint = ref<string | null>(null)

const activePeriods = computed(() => rows.value.filter((r) => r.status === 'active'))

async function loadTemplateOptions() {
  try {
    const res = await $fetch<{ items: { id: number; code: string; name: string; reportType: string; publishedRevisionId: number | null; applicableStandardVersionCode: string | null }[] }>('/api/reports/templates', { query: { size: 100 } })
    templateOptions.value = res.items
      .filter((t) => t.reportType === 'conformance' && t.publishedRevisionId !== null)
      .map((t) => ({ id: t.publishedRevisionId as number, code: t.code, name: t.name, applicableStandardVersionCode: t.applicableStandardVersionCode }))
  } catch {
    templateOptions.value = []
  }
}

function openWizard() {
  wizard.periodId = activePeriods.value[0]?.id ?? null
  wizard.templateId = null
  wizard.language = 'en'
  wizard.cutoffOn = todayInChina()
  wizard.name = ''
  wizardHint.value = null
  wizardOpen.value = true
  if (!templateOptions.value.length) loadTemplateOptions()
}

/** 选齐注册期与模板后取适用版本提示（不一致提示、不拦截——REPORT-01） */
watch([() => wizard.periodId, () => wizard.templateId], async () => {
  wizardHint.value = null
  if (wizard.periodId === null || wizard.templateId === null) return
  try {
    const res = await $fetch<{ hint: string | null }>('/api/reports/cr/assembly-hint', {
      query: { periodId: wizard.periodId, templateId: wizard.templateId },
    })
    wizardHint.value = res.hint
  } catch {
    wizardHint.value = null // 提示取不到不阻塞汇编（判定另有服务端兜底）
  }
})

async function submitWizard() {
  if (wizard.periodId === null) {
    ElMessage.warning('请选择注册期（限在用）')
    return
  }
  if (wizard.templateId === null) {
    ElMessage.warning('请选择已发布的 conformance（符合性报告）模板')
    return
  }
  if (!wizard.name.trim()) {
    ElMessage.warning('请填写报告名称')
    return
  }
  wizardSaving.value = true
  try {
    const created = await $fetch<{ reportId: number; revisionNo: number; previousFinal: { revisionNo: number; sourceChanged: boolean } | null; totals: { totalTargets: number; adoptedCount?: number; auditedApplicable: number; uncovered: number; validNotApplicable: number; coverageLabel: string } }>('/api/reports/cr', {
      method: 'POST',
      body: {
        periodId: wizard.periodId, templateId: wizard.templateId, language: wizard.language,
        assessmentCutoffOn: wizard.cutoffOn, name: wizard.name,
      },
    })
    ElMessage.success(`已汇编第 ${created.revisionNo} 修订草稿：条款 ${created.totals.totalTargets} 条、已审适用 ${created.totals.auditedApplicable}、未覆盖 ${created.totals.uncovered}、有效不适用 ${created.totals.validNotApplicable}、覆盖率 ${created.totals.coverageLabel}`)
    // 新建修订时的源比对提示（CR-14）：定稿后源数据已变化——新修订已采用当前数据，旧定稿需对照
    if (created.previousFinal?.sourceChanged) {
      ElMessage.warning(`源数据已变化（第 ${created.previousFinal.revisionNo} 修订定稿后）——本新修订已采用当前数据，原定稿版需对照新修订或重新汇编`)
    }
    wizardOpen.value = false
    await loadReports()
    await openEditor({ id: created.reportId } as CrReportListRow)
  } catch (err) {
    ElMessage.error(errorReason(err, '汇编失败，请稍后重试'))
  } finally {
    wizardSaving.value = false
  }
}

// ---------- 编辑/预览抽屉（L3〔三级〕页签承载——章节预览／逐条评估／正文编辑） ----------

const editorOpen = ref(false)
const editorTab = ref('preview')
const detail = ref<CrReportDetail | null>(null)
const preview = ref<CrPreview | null>(null)
const editorLoading = ref(false)

/** 是否可编辑（该期当前草稿才可编辑；已定稿／历史／已废弃草稿只读——工单 04 定稿冻结的另一侧） */
const editable = computed(() => detail.value?.report.isCurrentDraft === true && detail.value?.report.status === 'draft')

const visibleSections = computed(() => (preview.value?.sections ?? []).filter((s) => s.visible))

async function openEditor(row: { id: number }) {
  editorOpen.value = true
  editorLoading.value = true
  editorTab.value = 'preview'
  detail.value = null
  preview.value = null
  try {
    const [detailRes, previewRes] = await Promise.all([
      $fetch<CrReportDetail>(`/api/reports/cr/${row.id}`),
      $fetch<CrPreview>(`/api/reports/cr/${row.id}/preview`),
    ])
    detail.value = detailRes
    preview.value = previewRes
    // 正文编辑区从详情带出（公司资料与机队同步进编辑表单）
    bodyForm.declarationText = detailRes.body.declarationText ?? ''
    bodyForm.overviewText = detailRes.body.overviewText ?? ''
    bodyForm.company = { ...detailRes.companySnapshot }
    bodyForm.fleet = [...detailRes.body.fleet]
    bodyForm.applyCurrentOutput = false
    notesPatch.value = Object.fromEntries(detailRes.entries.map((e) => [e.entryKey, e.supplementalNote ?? '']))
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
  await loadReports()
}

// ---------- 正文编辑（CR-10：乐观锁；评估源字段无编辑入口） ----------

const bodySaving = ref(false)
const bodyForm = reactive({
  declarationText: '',
  overviewText: '',
  company: {} as Record<string, unknown>,
  fleet: [] as string[],
  applyCurrentOutput: false,
})
/** 逐条补充说明的本地编辑态（条目键 → 文本；保存时随正文一起提交） */
const notesPatch = ref<Record<string, string>>({})

function addFleetRow() {
  bodyForm.fleet.push('')
}

function removeFleetRow(index: number) {
  bodyForm.fleet.splice(index, 1)
}

async function saveBody() {
  if (detail.value === null) return
  const companySnapshot = bodyForm.company
  bodySaving.value = true
  try {
    const res = await $fetch<{ updatedRevision: number }>(`/api/reports/cr/${detail.value.report.id}/body`, {
      method: 'PUT',
      body: {
        updatedRevision: detail.value.report.updatedRevision,
        declarationText: bodyForm.declarationText || null,
        overviewText: bodyForm.overviewText || null,
        companySnapshot,
        fleet: bodyForm.fleet.map((f) => f.trim()).filter((f) => f.length > 0),
        supplementalNotes: Object.fromEntries(
          Object.entries(notesPatch.value).map(([key, note]) => [key, note.trim() ? note : null]),
        ),
        applyCurrentOutput: bodyForm.applyCurrentOutput,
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

// ---------- 刷新取数（CR-11：差异预览 → 确认应用两步；正文与补充说明不提示不覆盖） ----------

const diffOpen = ref(false)
const diff = ref<CrRefreshDiff | null>(null)
const diffLoading = ref(false)
const applying = ref(false)

async function openRefreshDiff() {
  if (detail.value === null) return
  diffLoading.value = true
  diff.value = null
  try {
    diff.value = await $fetch<CrRefreshDiff>(`/api/reports/cr/${detail.value.report.id}/refresh`)
    diffOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '刷新差异计算失败，请稍后重试'))
  } finally {
    diffLoading.value = false
  }
}

const diffEmpty = computed(() => diffIsEmptyOf(diff.value))

/** 差异清单是否为空形态（刷新确认与定稿确认两处共用——同一份判定） */
function diffIsEmptyOf(d: CrRefreshDiff | null): boolean {
  if (!d) return true
  return d.conclusionChanges.length === 0 && d.newGaps.length === 0 && d.issueChanges.length === 0
    && d.rowChanges.addedTargets.length === 0 && d.rowChanges.removedTargets.length === 0
    && d.rowChanges.before.total === d.rowChanges.after.total
}

async function applyRefresh() {
  if (detail.value === null) return
  applying.value = true
  try {
    const res = await $fetch<{ updatedRevision: number }>(`/api/reports/cr/${detail.value.report.id}/refresh`, { method: 'POST' })
    ElMessage.success(`已应用刷新（第 ${res.updatedRevision} 版）——正文与逐条补充说明按条目键保留`)
    diffOpen.value = false
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '应用刷新失败，请稍后重试'))
  } finally {
    applying.value = false
  }
}

// ---------- 定稿（CR-12/15，工单 04：缺口与源变化仅定格提示、不拦截；每期仅一份有效修订） ----------

const finalizeOpen = ref(false)
const finalizeChecking = ref(false)
const finalizeSubmitting = ref(false)
/** 定稿确认对话框里展示的源变化提示（复用 CR-11 的只读差异预览〔GET 不写行〕——展示「将定格的源变化」） */
const finalizeDiff = ref<CrRefreshDiff | null>(null)

/** 基础字段完整性（定稿前置——名称/公司资料/声明正文；服务端是权威，这里先逐项报出避免白跑） */
const finalizeMissing = computed(() => {
  if (detail.value === null) return [] as string[]
  const missing: string[] = []
  if (!detail.value.report.name.trim()) missing.push('报告名称为空')
  if (!hasCompanyName(detail.value.companySnapshot)) missing.push('公司资料缺少公司名称（在「正文编辑」的公司资料里填写）')
  if (!detail.value.body.declarationText || !detail.value.body.declarationText.trim()) missing.push('符合性声明正文为空（正文编辑页签可补）')
  return missing
})

/** 定稿将定格的缺口清单（当前采用行的三空行——覆盖缺口不拦截，确认记录第 15 项） */
const finalizeGaps = computed(() =>
  (detail.value?.entries ?? []).filter((e) => e.source.gap).map((e) => e.entryKey))

async function openFinalize() {
  if (detail.value === null) return
  if (finalizeMissing.value.length > 0) {
    ElMessage.error(`定稿前基础字段须完整——${finalizeMissing.value.join('；')}`)
    return
  }
  finalizeDiff.value = null
  finalizeChecking.value = true
  try {
    finalizeDiff.value = await $fetch<CrRefreshDiff>(`/api/reports/cr/${detail.value.report.id}/refresh`)
    finalizeOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '定稿前源比对失败，请稍后重试'))
  } finally {
    finalizeChecking.value = false
  }
}

async function submitFinalize() {
  if (detail.value === null) return
  finalizeSubmitting.value = true
  try {
    const res = await $fetch<{
      revisionNo: number
      finalizedAt: string
      previousFinalRevisionNo: number | null
      warnings: { gapEntryKeys: string[]; sourceChanged: boolean }
    }>(`/api/reports/cr/${detail.value.report.id}/finalize`, {
      method: 'POST',
      body: { updatedRevision: detail.value.report.updatedRevision },
    })
    ElMessage.success(`第 ${res.revisionNo} 修订已定稿（缺口 ${res.warnings.gapEntryKeys.length} 条仅定格提示${res.warnings.sourceChanged ? '；定稿时源已变化' : ''}）${res.previousFinalRevisionNo !== null ? `；原第 ${res.previousFinalRevisionNo} 修订已转历史（只读保留）` : ''}`)
    finalizeOpen.value = false
    await reloadEditor()
  } catch (err) {
    ElMessage.error(errorReason(err, '定稿失败，请稍后重试'))
  } finally {
    finalizeSubmitting.value = false
  }
}

// ---------- 候选下钻（CR-03/07：轨迹含排除原因与映射依据） ----------

const candidatesOpen = ref(false)
const candidatesLoading = ref(false)
const candidateTrace = ref<CrTargetSelection | null>(null)

async function openCandidates(entryKey: string) {
  if (detail.value === null) return
  candidatesLoading.value = true
  candidateTrace.value = null
  candidatesOpen.value = true
  try {
    candidateTrace.value = await $fetch<CrTargetSelection>(`/api/reports/cr/${detail.value.report.id}/candidates`, {
      query: { entryKey },
    })
  } catch (err) {
    ElMessage.error(errorReason(err, '候选轨迹装载失败，请稍后重试'))
    candidatesOpen.value = false
  } finally {
    candidatesLoading.value = false
  }
}

/** 候选表格行（模板循环里的行收窄用） */
interface CrCandidateRow {
  exclusionEntries: { reason: string; detail: string }[]
}

/** 排除原因按 reason（原因）分组展示（同类原因可对应多条明细——对式结构不靠索引对齐） */
const groupedExclusions = (entries: { reason: string; detail: string }[]) => {
  const groups = new Map<string, string[]>()
  for (const entry of entries) {
    const list = groups.get(entry.reason) ?? []
    list.push(entry.detail)
    groups.set(entry.reason, list)
  }
  return [...groups.entries()].map(([reason, details]) => ({ reason, details }))
}

// ---------- 预览展示小助手 ----------

const conclusionTagType = (label: string | null) => {
  if (label === null) return 'info'
  if (label.includes('不符合')) return 'danger'
  if (label === '不适用') return 'warning'
  return 'success'
}
const issueCategoryText = (category: string | null) =>
  category === 'finding' ? '发现项' : category === 'observation' ? '观察项' : category ?? '—'
/** 缺口条款按专业计数（条款编号首段为专业代码，如 ORG 1.1.1） */
function gapSummary(keys: string[]): string {
  const counts = new Map<string, number>()
  for (const k of keys) {
    const d = k.split(' ')[0] ?? k
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return [...counts.entries()].map(([d, n]) => `${d} ${n} 条`).join('、')
}

/** 输出参数快照的可读摘要（第几版参数、字体、水印、纸张与边距、页码位置） */
function outputSummary(params: unknown): string {
  const p = (params ?? {}) as { settingRevisionNo?: number; value?: Record<string, unknown> }
  const v = (p.value ?? {}) as {
    fonts?: { family?: string }[]
    watermark?: { content?: string; opacity?: number; position?: string; angle?: number } | null
    page?: { orientation?: string; marginMm?: { top?: number; right?: number; bottom?: number; left?: number }; pageNumber?: string }
  }
  const parts: string[] = []
  if (p.settingRevisionNo) parts.push(`第 ${p.settingRevisionNo} 版输出参数`)
  if (v.fonts?.length) parts.push(`字体 ${v.fonts.map((f) => f.family).filter(Boolean).join('、')}`)
  if (v.watermark?.content) parts.push(`水印「${v.watermark.content}」（透明度 ${Math.round((v.watermark.opacity ?? 0) * 100)}%，${v.watermark.position === 'center' ? '居中' : v.watermark.position ?? ''}，${v.watermark.angle ?? 0}°）`)
  else parts.push('无水印')
  if (v.page) {
    const m = v.page.marginMm
    parts.push(`${v.page.orientation === 'landscape' ? '横向' : '纵向'}${m ? `，边距 上${m.top} 右${m.right} 下${m.bottom} 左${m.left} 毫米` : ''}`)
  }
  return parts.join('；') || '（没有输出参数快照）'
}

const companyText = (company: Record<string, unknown>) => {
  const lines = companyDisplayLines(company)
  return lines.length ? lines.join('\n') : '（未填写公司资料——在「正文编辑」里填写）'
}
</script>

<template>
  <div class="cr-page">
    <h2>CR（符合性报告）管理</h2>
    <!-- 页头说明：注册期与 CR（符合性报告）的关系（CR-01；RULE-09/10 已确认口径） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="CR（符合性报告）按注册期（二十四个月）跨任务汇编，每期仅一份有效修订。"
      description="先维护注册期（起止日期、目标标准版本、汇编范围、公司信息，各期不得重叠——含历史期）；再按有效评估门槛逐条汇编（每条取最近一次有效评估，缺口与排除原因如实呈现）。已被报告引用的注册期内容只读，纠错请另建新期。" />

    <div v-if="summary" class="summary-row">
      <div class="sum-card"><div class="sum-num">{{ summary.entryCount }}</div><div class="sum-label">{{ summary.periodCode }} 条款总数</div></div>
      <div class="sum-card"><div class="sum-num">{{ summary.adoptedCount }}</div><div class="sum-label">已采用有效评估（{{ summary.coverage }}）</div></div>
      <div class="sum-card"><div class="sum-num warn">{{ summary.gapCount }}</div><div class="sum-label">覆盖缺口</div></div>
      <div class="sum-card"><div class="sum-num small">{{ summary.finalLabel }}</div><div class="sum-label">当前有效版本</div></div>
      <div class="sum-card"><div class="sum-num small">{{ summary.draftLabel }}</div><div class="sum-label">在编草稿</div></div>
      <span class="muted sum-note">统计取自{{ summary.baseLabel }}</span>
    </div>

    <!-- 注册期维护区块（工单 01） -->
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

    <!-- CR（符合性报告）列表（工单 03） -->
    <div class="pane-title-row">
      <span class="pane-title">CR（符合性报告）列表</span>
      <el-button v-if="canWrite" type="primary" size="small" @click="openWizard">汇编新报告</el-button>
      <span v-else class="muted">汇编与编辑需 report.write（质量审计管理人员）权限。</span>
    </div>
    <div class="table-pane reports-pane">
      <el-alert v-if="reportsError" type="error" :closable="false" :title="reportsError" />
      <el-skeleton v-else-if="reportsLoading" :rows="3" animated class="pad" />
      <el-table v-else :data="reports" border size="small" height="100%" empty-text="还没有 CR（符合性报告）——点「汇编新报告」按注册期创建草稿">
        <el-table-column label="注册期" width="150">
          <template #default="{ row }">
            {{ (row as CrReportListRow).periodCode }}
            <span class="muted">（{{ (row as CrReportListRow).periodName }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="修订" width="70">
          <template #default="{ row }">第 {{ (row as CrReportListRow).revisionNo }} 修订</template>
        </el-table-column>
        <el-table-column label="报告名称" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ (row as CrReportListRow).name }}</template>
        </el-table-column>
        <el-table-column label="语言" width="70">
          <template #default="{ row }">{{ languageText((row as CrReportListRow).language) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="150">
          <template #default="{ row }">
            <el-tag size="small" :type="statusTagType(row as CrReportListRow)">{{ (row as CrReportListRow).statusLabel }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="源比对" width="90">
          <template #default="{ row }">
            <!-- 已定稿行现算指纹比对（CR-14 提示条）：草稿与无法现算显示「—」 -->
            <el-tag v-if="(row as CrReportListRow).sourceChanged === true" size="small" type="danger">源已变化</el-tag>
            <span v-else-if="(row as CrReportListRow).sourceChanged === false" class="muted">一致</span>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
        <el-table-column label="截止日" width="110">
          <template #default="{ row }">{{ (row as CrReportListRow).assessmentCutoffOn }}</template>
        </el-table-column>
        <el-table-column label="采用/缺口" width="100">
          <template #default="{ row }">{{ (row as CrReportListRow).adoptedCount }} / {{ (row as CrReportListRow).gapCount }}</template>
        </el-table-column>
        <el-table-column label="创建" width="150">
          <template #default="{ row }">
            {{ formatChinaTime((row as CrReportListRow).createdAt) }}
            <span class="muted">（{{ (row as CrReportListRow).createdByName ?? '—' }}）</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="110" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEditor(row as CrReportListRow)">
              {{ (row as CrReportListRow).isCurrentDraft ? '编辑 / 预览' : '查看' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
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
          <CompanyInfoForm v-model="form.companyInfo" />
          <p class="muted form-hint">汇编报告时带入封面，报告里还可以再改；公司名称是定稿必填项。</p>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">{{ editingId === null ? '创建' : '保存' }}</el-button>
      </template>
    </el-dialog>

    <!-- 汇编向导（创建草稿——CR-01） -->
    <el-dialog v-model="wizardOpen" title="汇编 CR（符合性报告）草稿" width="640px" :close-on-click-modal="false">
      <el-form label-width="130px">
        <el-form-item label="注册期" required>
          <el-select v-model="wizard.periodId" placeholder="选择在用的注册期" style="width: 100%">
            <el-option v-for="p in activePeriods" :key="p.id" :value="p.id"
              :label="`${p.code}（${p.name}，${p.startsOn} 至 ${p.endsOn}，目标版本 ${p.standardVersionCode}）`" />
          </el-select>
          <p class="muted form-hint">取数为注册期内全部有效评估的累积（可跨任务、分批完成，不限定某一次全面审计）。</p>
        </el-form-item>
        <el-form-item label="报告模板" required>
          <el-select v-model="wizard.templateId" placeholder="选择已发布的符合性报告模板" style="width: 100%">
            <el-option v-for="t in templateOptions" :key="t.id" :value="t.id"
              :label="`${t.code} ${t.name}${t.applicableStandardVersionCode ? `（适用版本 ${t.applicableStandardVersionCode}）` : '（不限版本）'}`" />
          </el-select>
          <el-alert v-if="wizardHint" type="warning" :closable="false" class="wizard-hint" :title="wizardHint" />
        </el-form-item>
        <el-form-item label="报告语言" required>
          <el-radio-group v-model="wizard.language">
            <el-radio value="en">英文（en）——默认，对齐 IOSA（国际航协运行安全审计）报送习惯</el-radio>
            <el-radio value="zh">中文（zh）——标准条款正文为空显示「待翻译」</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="统计截止日" required>
          <el-date-picker v-model="wizard.cutoffOn" type="date" value-format="YYYY-MM-DD" placeholder="默认今天，可改" />
          <p class="muted form-hint">实际评估日期不得晚于截止日且须落在注册期内（按有效评估门槛自然过滤）。</p>
        </el-form-item>
        <el-form-item label="报告名称" required>
          <el-input v-model="wizard.name" maxlength="200" show-word-limit placeholder="如 Conformance Report 2027（封面用）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="wizardOpen = false">取消</el-button>
        <el-button type="primary" :loading="wizardSaving" @click="submitWizard">汇编并打开编辑</el-button>
      </template>
    </el-dialog>

    <!-- 编辑/预览抽屉（L3〔三级〕页签承载） -->
    <el-drawer v-model="editorOpen" size="78%" :with-header="true" class="cr-editor"
      :title="detail ? `${detail.report.name}（${detail.report.periodCode} 第 ${detail.report.revisionNo} 修订 · ${detail.report.statusLabel}）` : '报告'">
      <div v-if="editorLoading" class="pad"><el-skeleton :rows="8" animated /></div>
      <template v-else-if="detail && preview">
        <div class="editor-toolbar">
          <el-alert v-if="!editable" type="info" :closable="false"
            title="本修订只读（已定稿／历史／已被新修订替代的草稿）——内容冻结，源数据变化请新建修订。" />
          <!-- 源变化提示条（CR-14：已定稿形态打开时现算指纹比对——不一致提示需新修订，不改写内容） -->
          <el-alert v-if="detail.report.sourceChange?.changed === true" type="warning" :closable="false"
            :title="detail.report.sourceChange.note ?? '源数据已变化，需新修订或重新汇编'" />
          <el-alert v-else-if="detail.report.status !== 'draft' && detail.report.sourceChange?.changed === null" type="info" :closable="false"
            :title="detail.report.sourceChange.note ?? '无法现算源比对'" />
          <!-- 定稿时定格的提示回显（缺口清单与源变化提示——「当时提示了什么」可追溯） -->
          <el-alert v-if="detail.report.warnings" type="info" :closable="false" class="warnings-note"
            :title="`定稿时定格的提示（${formatChinaTime(detail.report.warnings.finalizedAt)} 由 ${detail.report.warnings.finalizedBy.displayName} 定稿）`"
            :description="detail.report.warnings.notes.length > 0 ? detail.report.warnings.notes.join('；') : '定稿时无缺口与源变化提示'" />
          <el-alert v-if="detail.templateHint" type="warning" :closable="false" :title="detail.templateHint" />
          <div class="toolbar-actions">
            <el-tag v-if="detail.report.status === 'historical'" type="info" size="small">历史修订 R{{ detail.report.revisionNo }}（第 {{ detail.report.revisionNo }} 修订）</el-tag>
            <el-tag v-else-if="detail.report.status === 'final'" type="success" size="small">有效修订 R{{ detail.report.revisionNo }}（第 {{ detail.report.revisionNo }} 修订，已定稿）</el-tag>
            <el-button v-if="editable" type="warning" size="small" :loading="diffLoading" @click="openRefreshDiff">刷新取数</el-button>
            <el-button v-if="editable && canFinalize" type="success" size="small" :loading="finalizeChecking" @click="openFinalize">定稿</el-button>
            <span v-else-if="editable" class="muted">定稿需 report.finalize（质量审计管理人员）权限。</span>
            <!-- 文档导出（工单 06）：Word（微软文字处理格式）/PDF（便携文档格式）生成→受控下载；权限 report.export（服务端闸权威） -->
            <template v-if="canExport">
              <el-button size="small" :loading="exporting === 'word'" @click="exportReport('word')">导出 Word（微软文字处理格式）</el-button>
              <el-button size="small" :loading="exporting === 'pdf'" @click="exportReport('pdf')">导出 PDF（便携文档格式）</el-button>
            </template>
            <span v-else class="muted">导出需 report.export 权限。</span>
            <span class="muted">取数参数：目标版本 {{ detail.params.standardVersionCode }}、专业 {{ disciplineText(detail.params.disciplines) }}、截止日 {{ detail.params.cutoffOn }}、问题状态取数时间 {{ formatChinaTime(detail.report.issueStateCapturedAt) }}</span>
          </div>
        </div>
        <el-tabs v-model="editorTab" class="editor-tabs">
          <!-- 章节预览（CR-09：八章节照模板快照渲染） -->
          <el-tab-pane label="章节预览" name="preview">
            <div v-for="section in visibleSections" :key="section.key" class="preview-section">
              <h4 class="section-title">{{ section.label }}</h4>
              <!-- 封面 -->
              <template v-if="section.key === 'cover'">
                <el-descriptions :column="2" border size="small">
                  <el-descriptions-item label="报告名称">{{ preview.cover.reportName }}</el-descriptions-item>
                  <el-descriptions-item label="注册期">{{ preview.cover.periodCode }}（{{ preview.cover.periodName }}）</el-descriptions-item>
                  <el-descriptions-item label="注册期区间">{{ preview.cover.startsOn }} 至 {{ preview.cover.endsOn }}</el-descriptions-item>
                  <el-descriptions-item label="目标标准版本">{{ preview.cover.standardVersionCode }}</el-descriptions-item>
                  <el-descriptions-item label="报告语言">{{ languageText(preview.cover.language) }}</el-descriptions-item>
                  <el-descriptions-item label="修订与状态">第 {{ preview.cover.revisionNo }} 修订 · {{ preview.cover.statusLabel }}</el-descriptions-item>
                  <el-descriptions-item label="统计截止日">{{ preview.cover.assessmentCutoffOn }}</el-descriptions-item>
                  <el-descriptions-item label="定稿信息">
                    {{ preview.cover.finalizedAt ? `${formatChinaTime(preview.cover.finalizedAt)} 由 ${preview.cover.finalizedBy} 定稿` : '（定稿后显示定稿人与时间）' }}
                  </el-descriptions-item>
                  <el-descriptions-item label="公司资料" :span="2">
                    <pre class="company-pre">{{ companyText(preview.cover.company) }}</pre>
                  </el-descriptions-item>
                </el-descriptions>
              </template>
              <!-- 符合性声明 -->
              <template v-else-if="section.key === 'declaration'">
                <p class="declaration-text">{{ preview.declaration.text ?? '（声明正文未填写——正文编辑页签可补）' }}</p>
                <p class="muted">{{ preview.declaration.note }}</p>
              </template>
              <!-- 审计员名册（有效授权者；等级仅档案展示） -->
              <template v-else-if="section.key === 'roster'">
                <el-table :data="preview.roster" border size="small" empty-text="没有有效授权的审计员（名册只列在有效期内且状态有效的授权持有人）">
                  <el-table-column label="姓名" width="110">
                    <template #default="{ row }">{{ (row as CrRosterRow).displayName }}</template>
                  </el-table-column>
                  <el-table-column label="单位" min-width="140">
                    <template #default="{ row }">{{ (row as CrRosterRow).organizationName ?? '—' }}</template>
                  </el-table-column>
                  <el-table-column label="岗位" min-width="140">
                    <template #default="{ row }">{{ (row as CrRosterRow).jobTitle ?? '—' }}</template>
                  </el-table-column>
                  <el-table-column label="资质等级（仅档案）" width="130">
                    <template #default="{ row }">{{ (row as CrRosterRow).auditorGrade ?? '未登记' }}</template>
                  </el-table-column>
                  <el-table-column label="有效授权（专业·有效期）" min-width="280">
                    <template #default="{ row }">
                      <span v-for="a in (row as CrRosterRow).authorizations" :key="a.disciplineCode" class="auth-chip">
                        {{ DISCIPLINE_NAMES[a.disciplineCode] ?? a.disciplineCode }}（{{ a.validFrom }} 至 {{ a.validUntil }}）
                      </span>
                    </template>
                  </el-table-column>
                </el-table>
              </template>
              <!-- 运行概况与机队 -->
              <template v-else-if="section.key === 'overview'">
                <p class="declaration-text">{{ preview.overview.overviewText ?? '（运行概况正文未填写——正文编辑页签可补）' }}</p>
                <el-table v-if="preview.overview.fleet.length" :data="preview.overview.fleet.map((f, i) => ({ index: i + 1, text: f }))" border size="small">
                  <el-table-column label="序号" width="60" prop="index" />
                  <el-table-column label="机队条目" prop="text" />
                </el-table>
                <p v-else class="muted">（机队列表为空——正文编辑页签可增删）</p>
              </template>
              <!-- 参考文件（汇聚去重） -->
              <template v-else-if="section.key === 'references'">
                <p v-if="preview.references.length === 0" class="muted">（各条款暂无参考文件）</p>
                <ol v-else class="reference-list">
                  <li v-for="ref in preview.references" :key="ref">{{ ref }}</li>
                </ol>
              </template>
              <!-- 逐条 ISARP（IOSA 标准与建议措施）表 -->
              <template v-else-if="section.key === 'assessments'">
                <el-table :data="preview.assessments" border size="small" max-height="420">
                  <el-table-column label="条款" width="120">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).entryKey }}</template>
                  </el-table-column>
                  <el-table-column label="性质" width="60">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).nature }}</template>
                  </el-table-column>
                  <el-table-column label="审计日期" width="110">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).assessedOn ?? '—（缺口）' }}</template>
                  </el-table-column>
                  <el-table-column label="审计员" width="100">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).assigneeName ?? '—' }}</template>
                  </el-table-column>
                  <el-table-column label="符合性状态" width="120">
                    <template #default="{ row }">
                      <el-tag size="small" :type="conclusionTagType((row as CrPreviewEntry).conclusionLabel)">
                        {{ (row as CrPreviewEntry).conclusionLabel ?? '未覆盖' }}
                      </el-tag>
                    </template>
                  </el-table-column>
                  <el-table-column label="不符合描述或不适用原因" min-width="200" show-overflow-tooltip>
                    <template #default="{ row }">
                      {{ (row as CrPreviewEntry).comment ?? (row as CrPreviewEntry).notApplicableReason ?? '—' }}
                    </template>
                  </el-table-column>
                  <el-table-column label="参考文件" min-width="160" show-overflow-tooltip>
                    <template #default="{ row }">{{ (row as CrPreviewEntry).referenceDocuments.join('；') || '—' }}</template>
                  </el-table-column>
                  <el-table-column label="补充说明" min-width="160" show-overflow-tooltip>
                    <template #default="{ row }">{{ (row as CrPreviewEntry).supplementalNote ?? '—' }}</template>
                  </el-table-column>
                  <el-table-column label="未关闭问题" width="90">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).openIssueCount > 0 ? (row as CrPreviewEntry).openIssueCount : '—' }}</template>
                  </el-table-column>
                  <el-table-column label="数据库引用" width="190">
                    <template #default="{ row }">{{ (row as CrPreviewEntry).dbReference ?? '—' }}</template>
                  </el-table-column>
                </el-table>
              </template>
              <!-- 问题与整改状态 -->
              <template v-else-if="section.key === 'issues'">
                <el-table :data="preview.issues" border size="small" empty-text="没有关联未关闭问题（最新评估为符合时未关闭问题仍在此展示）">
                  <el-table-column label="问题编号" width="150">
                    <template #default="{ row }">{{ row.number }}</template>
                  </el-table-column>
                  <el-table-column label="类别" width="90">
                    <template #default="{ row }">{{ issueCategoryText(row.category) }}</template>
                  </el-table-column>
                  <el-table-column label="发现日期" width="110">
                    <template #default="{ row }">{{ row.discoveredOn }}</template>
                  </el-table-column>
                  <el-table-column label="完成期限" width="110">
                    <template #default="{ row }">{{ row.dueOn ?? '—' }}</template>
                  </el-table-column>
                  <el-table-column label="办理状态" width="110">
                    <template #default="{ row }">{{ row.status }}</template>
                  </el-table-column>
                  <el-table-column label="关联条款" min-width="200" show-overflow-tooltip>
                    <template #default="{ row }">{{ row.targetCodes.join('、') }}</template>
                  </el-table-column>
                </el-table>
              </template>
              <!-- 覆盖校验 -->
              <template v-else-if="section.key === 'coverage'">
                <template v-if="preview.coverage">
                  <el-descriptions :column="4" border size="small" class="coverage-desc">
                    <el-descriptions-item label="条款总数">{{ preview.coverage.overall.totalTargets }}</el-descriptions-item>
                    <el-descriptions-item label="有效不适用（双排除）">{{ preview.coverage.overall.validNotApplicable }}</el-descriptions-item>
                    <el-descriptions-item label="已审适用">{{ preview.coverage.overall.auditedApplicable }}</el-descriptions-item>
                    <el-descriptions-item label="未覆盖">{{ preview.coverage.overall.uncovered }}</el-descriptions-item>
                    <el-descriptions-item label="不符合数">{{ preview.coverage.overall.nonconforming }}</el-descriptions-item>
                    <el-descriptions-item label="覆盖率" :span="3">{{ preview.coverage.overall.coverageLabel }}</el-descriptions-item>
                  </el-descriptions>
                  <el-table :data="(preview.coverage.groups as { disciplineCode: string; disciplineName: string; totalTargets: number; auditedApplicable: number; uncovered: number; coverageLabel: string }[])" border size="small" class="coverage-groups">
                    <el-table-column label="专业" width="160">
                      <template #default="{ row }">{{ row.disciplineName }}（{{ row.disciplineCode }}）</template>
                    </el-table-column>
                    <el-table-column label="条款总数" width="100" prop="totalTargets" />
                    <el-table-column label="已审适用" width="100" prop="auditedApplicable" />
                    <el-table-column label="未覆盖" width="100" prop="uncovered" />
                    <el-table-column label="覆盖率" prop="coverageLabel" />
                  </el-table>
                  <p class="muted">覆盖口径：有效不适用从分子分母均排除；有效不符合也属已审（已审不等于符合）；适用条款数为 0 时显示「—（无适用条款）」。当前标准库仅 ORG（组织）分册——覆盖率非全专业口径。</p>
                </template>
                <p v-else class="muted">（无覆盖快照）</p>
              </template>
            </div>
          </el-tab-pane>

          <!-- 逐条评估（候选下钻＋补充说明编辑） -->
          <el-tab-pane label="逐条评估" name="entries">
            <el-alert type="info" :closable="false" class="source-readonly-note"
              title="评估源字段（结论、实际日期、审计员、参考文件、成熟度）只读——本报告不改动评估事实，确需修正请回来源办理（退回补充等既有链路）。"
              description="补充说明是报告侧的附注（与源评估分开）；「候选」可下钻该条款的全部候选评估与排除原因（取数轨迹）。" />
            <el-table :data="detail.entries" border size="small" max-height="520">
              <el-table-column label="条款" width="120">
                <template #default="{ row }">{{ row.entryKey }}</template>
              </el-table-column>
              <el-table-column label="符合性状态" width="110">
                <template #default="{ row }">
                  <el-tag size="small" :type="conclusionTagType(row.source.conclusionLabel)">{{ row.source.conclusionLabel ?? '未覆盖' }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="审计日期" width="105">
                <template #default="{ row }">{{ row.source.assessedOn ?? '—（缺口）' }}</template>
              </el-table-column>
              <el-table-column label="审计员" width="95">
                <template #default="{ row }">{{ row.source.assigneeName ?? '—' }}</template>
              </el-table-column>
              <el-table-column label="成熟度" width="90">
                <template #default="{ row }">{{ row.source.maturity ? '有记录' : '—' }}</template>
              </el-table-column>
              <el-table-column label="补充说明（报告侧附注）" min-width="220">
                <template #default="{ row }">
                  <el-input v-if="editable" v-model="notesPatch[row.entryKey]" size="small" maxlength="500"
                    placeholder="与源评估分开的报告补充说明（保存正文时一并提交）" />
                  <span v-else>{{ row.supplementalNote ?? '—' }}</span>
                </template>
              </el-table-column>
              <el-table-column label="操作" width="90" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click="openCandidates(row.entryKey)">候选</el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>

          <!-- 正文编辑（CR-10） -->
          <el-tab-pane label="正文编辑" name="body" :disabled="!editable">
            <el-form label-width="130px" class="body-form">
              <el-form-item label="符合性声明正文">
                <el-input v-model="bodyForm.declarationText" type="textarea" :rows="5" maxlength="5000" show-word-limit
                  placeholder="定稿前必填：公司对本报告内容真实、完整的声明" />
              </el-form-item>
              <el-form-item label="运行概况正文">
                <el-input v-model="bodyForm.overviewText" type="textarea" :rows="5" maxlength="5000" show-word-limit placeholder="运行概况章节的正文" />
              </el-form-item>
              <el-form-item label="公司资料">
                <CompanyInfoForm v-model="bodyForm.company" />
              </el-form-item>
              <el-form-item label="机队列表">
                <div class="fleet-editor">
                  <div v-for="(_, index) in bodyForm.fleet" :key="index" class="fleet-row">
                    <el-input v-model="bodyForm.fleet[index]" maxlength="200" placeholder="如 B737-800／B-20DE（一架或一型一条，可增删）" />
                    <el-button link type="danger" @click="removeFleetRow(index)">删除</el-button>
                  </div>
                  <el-button size="small" @click="addFleetRow">添加机队条目</el-button>
                </div>
              </el-form-item>
              <el-form-item label="输出参数">
                <el-checkbox v-model="bodyForm.applyCurrentOutput">保存时改用当前的输出参数（字体、水印、页面）；已定稿报告不受全局配置变化影响</el-checkbox>
                <p class="muted form-hint">本报告当前使用：{{ outputSummary(detail.outputParameters) }}</p>
              </el-form-item>
              <el-form-item>
                <el-button type="primary" :loading="bodySaving" @click="saveBody">保存正文</el-button>
                <span class="muted">当前第 {{ detail.report.updatedRevision }} 版；冲突时提示并需刷新。</span>
              </el-form-item>
            </el-form>
          </el-tab-pane>
        </el-tabs>
      </template>
    </el-drawer>

    <!-- 刷新取数差异确认（CR-11：先提示、确认后应用） -->
    <el-dialog v-model="diffOpen" title="刷新取数·变更影响确认" width="720px" :close-on-click-modal="false">
      <template v-if="diff">
        <el-alert type="warning" :closable="false" class="diff-note"
          title="确认后才应用本次刷新；人工正文与逐条补充说明按条目键保留（不提示不覆盖）。" />
        <el-descriptions :column="3" border size="small" class="diff-desc">
          <el-descriptions-item label="条款行数">{{ diff.rowChanges.before.total }} → {{ diff.rowChanges.after.total }}</el-descriptions-item>
          <el-descriptions-item label="被采用">{{ diff.rowChanges.before.adopted }} → {{ diff.rowChanges.after.adopted }}</el-descriptions-item>
          <el-descriptions-item label="缺口">{{ diff.rowChanges.before.gaps }} → {{ diff.rowChanges.after.gaps }}</el-descriptions-item>
        </el-descriptions>
        <p v-if="diff.rowChanges.addedTargets.length" class="diff-line">新增条款行：{{ diff.rowChanges.addedTargets.join('、') }}</p>
        <p v-if="diff.rowChanges.removedTargets.length" class="diff-line">移除条款行：{{ diff.rowChanges.removedTargets.join('、') }}</p>
        <p v-if="diffEmpty" class="muted">源数据与当前采用行一致——刷新无变化。</p>
        <template v-if="diff.conclusionChanges.length">
          <h5 class="diff-title">结论变化（{{ diff.conclusionChanges.length }} 条）</h5>
          <el-table :data="diff.conclusionChanges" border size="small" max-height="180">
            <el-table-column label="条款" width="120" prop="entryKey" />
            <el-table-column label="原结论">
              <template #default="{ row }">{{ row.fromLabel ?? '（缺口）' }}</template>
            </el-table-column>
            <el-table-column label="新结论">
              <template #default="{ row }">{{ row.toLabel ?? '（缺口）' }}</template>
            </el-table-column>
          </el-table>
        </template>
        <p v-if="diff.newGaps.length" class="diff-line diff-warn">新增缺口：{{ diff.newGaps.join('、') }}（原有有效评估重跑后不再满足门槛）</p>
        <template v-if="diff.issueChanges.length">
          <h5 class="diff-title">关联问题状态变化（{{ diff.issueChanges.length }} 条）</h5>
          <el-table :data="diff.issueChanges" border size="small" max-height="180">
            <el-table-column label="条款" width="120" prop="entryKey" />
            <el-table-column label="问题" width="140" prop="number" />
            <el-table-column label="变化" width="100" prop="kind" />
            <el-table-column label="说明" prop="detail" />
          </el-table>
        </template>
        <p class="muted">问题状态取数时间：{{ formatChinaTime(diff.issueStateCapturedAt.current) }} → {{ formatChinaTime(diff.issueStateCapturedAt.after) }}（与评估截止日分别表示）</p>
      </template>
      <template #footer>
        <el-button @click="diffOpen = false">取消</el-button>
        <el-button type="warning" :loading="applying" :disabled="diffEmpty" @click="applyRefresh">确认应用刷新</el-button>
      </template>
    </el-dialog>

    <!-- 定稿确认（CR-12/15：缺口与源变化将定格进警示快照、不拦截；每期仅一份有效修订） -->
    <el-dialog v-model="finalizeOpen" title="定稿 CR（符合性报告）确认" width="720px" :close-on-click-modal="false">
      <template v-if="detail">
        <el-alert type="warning" :closable="false" class="diff-note"
          title="定稿即冻结本修订全部快照（正文、模板、源评估、问题状态、输出参数）；覆盖缺口与源变化仅定格提示、不拦截。每注册期仅一份有效修订——本修订定稿后，原有效修订自动转历史（只读保留）。" />
        <el-descriptions :column="2" border size="small" class="diff-desc">
          <el-descriptions-item label="修订与状态">第 {{ detail.report.revisionNo }} 修订 · {{ detail.report.statusLabel }}</el-descriptions-item>
          <el-descriptions-item label="覆盖缺口">{{ finalizeGaps.length }} 条（仅定格提示，不拦截）</el-descriptions-item>
        </el-descriptions>
        <p v-if="finalizeGaps.length" class="diff-line">
          将定格的缺口条款按专业：{{ gapSummary(finalizeGaps) }}。<br>
          <span class="muted">前 {{ Math.min(20, finalizeGaps.length) }} 条：{{ finalizeGaps.slice(0, 20).join('、') }}{{ finalizeGaps.length > 20 ? ` 等 ${finalizeGaps.length} 条（完整清单见「逐条评估」页签）` : '' }}</span>
        </p>
        <template v-if="finalizeDiff">
          <p v-if="diffIsEmptyOf(finalizeDiff)" class="muted">源数据与当前采用行一致——无源变化提示。</p>
          <p v-else class="diff-line diff-warn">
            将定格的源变化提示：结论变化 {{ finalizeDiff.conclusionChanges.length }} 条、新增缺口 {{ finalizeDiff.newGaps.length }} 条、关联问题变化 {{ finalizeDiff.issueChanges.length }} 条——不拦截，本修订按当前采用行定稿（变化内容经新修订体现）。
          </p>
        </template>
        <p class="muted">定稿人：{{ auth.user?.displayName ?? auth.user?.account ?? '—' }}；定稿后内容冻结，源数据再有变化经新建修订体现。</p>
      </template>
      <template #footer>
        <el-button @click="finalizeOpen = false">取消</el-button>
        <el-button type="success" :loading="finalizeSubmitting" @click="submitFinalize">确认定稿</el-button>
      </template>
    </el-dialog>

    <!-- 候选下钻（CR-03/07） -->
    <el-dialog v-model="candidatesOpen" :title="candidateTrace ? `条款 ${candidateTrace.targetItemCode} 的候选评估与排除原因` : '候选评估'" width="860px">
      <el-skeleton v-if="candidatesLoading" :rows="4" animated />
      <template v-else-if="candidateTrace">
        <el-alert :type="candidateTrace.adopted ? 'success' : 'warning'" :closable="false" class="diff-note"
          :title="candidateTrace.adopted
            ? `被采用：评估 ${candidateTrace.adopted.assessmentId}（${candidateTrace.adopted.assessedOn}，${candidateTrace.adopted.source.assigneeName}，${candidateTrace.adopted.conclusionLabel}${candidateTrace.adopted.mappingId !== null ? `，经映射 ${candidateTrace.adopted.mappingId} 沿用` : ''}）`
            : '未覆盖：没有通过五门槛的候选（缺口条款）——补审经计划编制新建专项条目，不自动生成任务'" />
        <el-table :data="candidateTrace.candidates" border size="small" max-height="320">
          <el-table-column label="实际日期" width="105">
            <template #default="{ row }">{{ row.assessedOn ?? '（未填）' }}</template>
          </el-table-column>
          <el-table-column label="复核时间" width="150">
            <template #default="{ row }">{{ row.reviewedAt ? formatChinaTime(row.reviewedAt) : '—' }}</template>
          </el-table-column>
          <el-table-column label="任务" width="130">
            <template #default="{ row }">{{ row.taskCode ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="评估标识／实例" width="130">
            <template #default="{ row }">{{ row.assessmentId }}／{{ row.executionId }}</template>
          </el-table-column>
          <el-table-column label="审计员" width="95">
            <template #default="{ row }">{{ row.assigneeName }}</template>
          </el-table-column>
          <el-table-column label="结论" width="110">
            <template #default="{ row }">{{ row.conclusion ?? '（未填）' }}</template>
          </el-table-column>
          <el-table-column label="是否采用" width="80">
            <template #default="{ row }">
              <el-tag size="small" :type="row.adopted ? 'success' : 'info'">{{ row.adopted ? '采用' : '排除' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="排除原因（原因×明细）" min-width="240">
            <template #default="{ row }">
              <template v-if="(row as CrCandidateRow).exclusionEntries.length">
                <div v-for="group in groupedExclusions((row as CrCandidateRow).exclusionEntries)" :key="group.reason" class="exclusion-group">
                  <b>{{ group.reason }}</b>
                  <div v-for="d in group.details" :key="d" class="muted">{{ d }}</div>
                </div>
              </template>
              <span v-else>通过五门槛{{ row.mappingId !== null ? `（经映射 ${row.mappingId} 沿用）` : '' }}</span>
            </template>
          </el-table-column>
          <!-- 跳转（CR-07／票面验收：可跳转有权限的实施或整改记录——R09〔第 9 轮〕缺失①补落） -->
          <el-table-column label="跳转" width="150">
            <template #default="{ row }">
              <NuxtLink :to="`/execution/assessment?id=${row.executionId}`" target="_blank" class="link">实施记录</NuxtLink>
              <NuxtLink :to="`/issues?clauseNo=${encodeURIComponent(candidateTrace.targetItemCode)}`" target="_blank" class="link issue-jump">按条款查问题</NuxtLink>
            </template>
          </el-table-column>
        </el-table>
        <template v-if="candidateTrace.relatedIssues.length">
          <h5 class="diff-title">关联未关闭问题（最新评估为符合时仍展示）</h5>
          <el-table :data="candidateTrace.relatedIssues" border size="small">
            <el-table-column label="问题编号" width="150" prop="number" />
            <el-table-column label="类别" width="90">
              <template #default="{ row }">{{ issueCategoryText(row.category) }}</template>
            </el-table-column>
            <el-table-column label="发现日期" width="110" prop="discoveredOn" />
            <el-table-column label="办理状态" width="110" prop="status" />
            <el-table-column label="完成期限" width="110">
              <template #default="{ row }">{{ row.dueOn ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="跳转" width="90">
              <template #default>
                <NuxtLink :to="`/issues?clauseNo=${encodeURIComponent(candidateTrace.targetItemCode)}`" target="_blank" class="link">台账</NuxtLink>
              </template>
            </el-table-column>
          </el-table>
        </template>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.summary-row { display: flex; gap: 10px; align-items: stretch; flex-wrap: wrap; margin-bottom: 10px; }
.sum-card { border: 1px solid #e4edf3; border-radius: 4px; background: #fff; padding: 8px 14px; min-width: 130px; }
.sum-num { font-size: 22px; font-weight: 600; color: #1f5f8b; }
.sum-num.warn { color: #e6a23c; }
.sum-num.small { font-size: 15px; line-height: 30px; }
.sum-label { font-size: 12px; color: #909399; }
.sum-note { align-self: flex-end; }
.cr-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 4px; }
.head-note { margin-bottom: 10px; flex: none; }
.pane-title-row { display: flex; align-items: center; gap: 12px; margin: 4px 0 8px; flex: none; }
.pane-title { font-size: 13px; font-weight: 600; color: #303133; }
.table-pane { flex: none; min-height: 180px; max-height: 320px; display: flex; flex-direction: column; margin-bottom: 12px; }
.reports-pane { min-height: 200px; max-height: 360px; }
.muted { color: #909399; font-size: 12px; }
.form-hint { margin: 2px 0 0; }
.range-sep { margin: 0 8px; color: #606266; }
.pad { padding: 12px; }
.wizard-hint { margin-top: 6px; }
.editor-toolbar { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
.toolbar-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.editor-tabs { flex: 1; min-height: 0; }
.preview-section { margin-bottom: 18px; }
.section-title { margin: 0 0 8px; font-size: 13px; font-weight: 600; color: #006da6; border-left: 3px solid #006da6; padding-left: 8px; }
.company-pre { margin: 0; white-space: pre-wrap; font-size: 12px; }
.declaration-text { white-space: pre-wrap; margin: 0 0 8px; font-size: 13px; }
.reference-list { margin: 0; padding-left: 20px; font-size: 13px; }
.auth-chip { display: inline-block; margin-right: 10px; font-size: 12px; }
.coverage-desc { margin-bottom: 8px; }
.coverage-groups { margin-bottom: 8px; }
.source-readonly-note { margin-bottom: 8px; }
.body-form { max-width: 760px; }
.fleet-editor { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.fleet-row { display: flex; gap: 8px; align-items: center; }
.diff-note { margin-bottom: 8px; }
.warnings-note :deep(.el-alert__description) { max-height: 96px; overflow: auto; white-space: pre-wrap; }
.diff-desc { margin-bottom: 8px; }
.diff-line { margin: 4px 0; font-size: 13px; }
.diff-warn { color: #b45200; }
.diff-title { margin: 10px 0 6px; font-size: 13px; font-weight: 600; color: #303133; }
.exclusion-group { margin-bottom: 4px; }
.link { color: var(--el-color-primary); text-decoration: none; }
.issue-jump { margin-left: 8px; }
</style>
