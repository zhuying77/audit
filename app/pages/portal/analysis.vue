<script setup lang="ts">
// 数据分析看板（M4（里程碑 4，报告）工单 08，ANALYSIS-01—06、D10）：四 L3（三级）页签——不符合项趋势 /
// 重复问题 TOP10（前十）/ 平均关闭天数与整改关闭率 / 审计覆盖率。口径在服务端 analysis-service.ts
//（口径说明条的三行文案随结果返回——页面只展示，不自持第二份口径）：
// - 趋势：按发现日期按月、发现项/观察项分列；撤销问题单独计数、不入趋势；关闭不减少历史发现数；
// - TOP10（前十）：同条款跨 ≥2 任务＝「重复候选」，按任务数、次数降序——不据此推断事实或根因相同；
// - 关闭天数：默认已关闭发现项（可切观察项）、按关闭日期区间、自然日不扣延期；未关闭不入均值、
//   另示积压；整改关闭率＝当前已关闭/（已关闭＋当前未关闭）——当前状态现算；
// - 覆盖率：复用 CR（符合性报告）取数与覆盖引擎（与报告同一份取数）；非完整标准库明示（当前库仅
//   ORG（组织）分册——提示按目标版本实际入库分册现算）；补审安排链至计划编制页，不自动生成任务。
// ECharts（开源图表库）按页签懒加载（import() 动态导入——防首屏全量打包）；配色邮航蓝系。
// 图表与排名点击→来源明细表（ANALYSIS-04）→进一步打开对应详情页；空态与分母为零如实提示
//（ANALYSIS-06——不以零值或 100% 误导）；明细导出（ANALYSIS-05）需 report.export——无权按钮隐藏
// 且接口 403（服务端判定，不依赖显隐）。
import type {
  AnalysisIssueRow, AnalysisPeriodOption, ClosingStatsResult, CoverageDetailRow, CoverageViewResult,
  RepeatTopResult, TrendStatsResult,
} from '~~/server/utils/analysis-service'
import { AUDIT_TYPE_LABELS, REPEAT_CANDIDATE_NOTICE } from '~~/server/utils/analysis-labels'
import { errorReason } from '~/utils/error-reason'
import { flattenOrgs } from '~/utils/org-tree'
import type { OrgNode } from '~~/server/utils/user-service'
import { useAuthStore } from '~/stores/auth'

useHead({ title: '数据分析看板' })

const auth = useAuthStore()

/** 审计类型筛选项（显示文案带中文括注——R22（第 22 轮）判断题4 处置：直接复用 analysis-labels 的
 *  AUDIT_TYPE_LABELS〔审计类型词表〕，不再手抄第二份；值域即计划条目的五枚举） */
const AUDIT_TYPE_OPTIONS = AUDIT_TYPE_LABELS

// ---------- ECharts（开源图表库）按需加载（页签首次激活时动态导入——不进首屏包） ----------

type EchartsModule = typeof import('echarts')
let echartsModule: EchartsModule | null = null
async function ensureEcharts(): Promise<EchartsModule> {
  echartsModule ??= await import('echarts')
  return echartsModule
}

/** 邮航蓝系图表配色（主蓝→浅蓝梯度；区分度优先，同一图表内系列按序取用） */
const CHART_COLORS = ['#006da6', '#4da3d8', '#9dcbe8', '#0a5c8f', '#17b8dd', '#c9dce8']

// ---------- 页签与公共小件 ----------

type PaneName = 'trend' | 'repeat' | 'closing' | 'coverage'
const PANES: PaneName[] = ['trend', 'repeat', 'closing', 'coverage']
// 当前分析页由地址里的 tab 参数决定（UI（用户界面）对齐切片：四个分析在框架页签条上切换，见 app/utils/nav.ts）；
// 没有或不认识时为「不符合项趋势」。页面内原有的 el-tabs 只保留内容切换、隐藏自己的页签头
const route = useRoute()
function paneFromQuery(): PaneName {
  const q = route.query.tab
  return typeof q === 'string' && (PANES as string[]).includes(q) ? q as PaneName : 'trend'
}
const activeTab = ref<PaneName>(paneFromQuery())
watch(() => route.query.tab, () => { activeTab.value = paneFromQuery() })
const paneLoaded = ref<Record<PaneName, boolean>>({ trend: false, repeat: false, closing: false, coverage: false })

/** 责任单位下拉（组织树拉平——与台账页同款取数） */
const unitOptions = ref<Array<{ id: number; label: string }>>([])
onMounted(async () => {
  try {
    const orgs = await $fetch<{ items: OrgNode[] }>('/api/roster/organizations')
    unitOptions.value = flattenOrgs(orgs.items).map((n) => ({ id: n.id, label: n.name }))
  } catch { /* 下拉装不上不阻塞看板——筛选仍可经其它维度生效 */ }
})

/** 日期区间（el-date-picker 的 daterange 值；清空为 null） */
type RangeValue = [string, string] | null

// ---------- ① 趋势页签 ----------

const trendFilter = reactive({
  range: null as RangeValue,
  departmentId: '' as number | '',
  auditType: '',
  category: '',
  sourceType: '',
})
const trend = ref<TrendStatsResult | null>(null)
const trendLoading = ref(false)
const trendError = ref<string | null>(null)
const trendDrillMonth = ref<string | null>(null)
const trendDetail = ref<{ items: AnalysisIssueRow[]; total: number } | null>(null)

function trendQuery(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    discoveredFrom: trendFilter.range?.[0] || undefined,
    discoveredTo: trendFilter.range?.[1] || undefined,
    departmentId: trendFilter.departmentId || undefined,
    auditType: trendFilter.auditType || undefined,
    category: trendFilter.category || undefined,
    sourceType: trendFilter.sourceType || undefined,
    ...extra,
  }
}

async function loadTrend() {
  trendLoading.value = true
  try {
    trend.value = await $fetch<TrendStatsResult>('/api/analysis/trend', { query: trendQuery() })
    trendError.value = null
    trendDrillMonth.value = null
    trendDetail.value = null
    await renderTrendChart()
  } catch (err) {
    trendError.value = errorReason(err, '趋势统计加载失败，请稍后重试')
  } finally {
    trendLoading.value = false
  }
}

async function drillTrend(month: string) {
  trendDrillMonth.value = month
  try {
    trendDetail.value = await $fetch<{ items: AnalysisIssueRow[]; total: number }>('/api/analysis/trend/issues', {
      query: trendQuery({ month }),
    })
  } catch (err) {
    ElMessage.error(errorReason(err, '趋势明细加载失败'))
  }
}

const trendChartEl = ref<HTMLDivElement | null>(null)
let trendChart: import('echarts').ECharts | null = null

async function renderTrendChart() {
  await nextTick() // 等模板把容器渲染出来再初始化（隐藏容器拿不到尺寸）
  if (!trend.value || !trendChartEl.value) return
  const echarts = await ensureEcharts()
  trendChart ??= echarts.init(trendChartEl.value)
  trendChart.setOption({
    color: CHART_COLORS,
    tooltip: { trigger: 'axis' },
    legend: { data: ['发现项', '观察项'], top: 0 },
    grid: { left: 48, right: 24, top: 36, bottom: 32 },
    xAxis: { type: 'category', data: trend.value.months.map((m) => m.month) },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      { name: '发现项', type: 'bar', barMaxWidth: 26, data: trend.value.months.map((m) => m.finding) },
      { name: '观察项', type: 'bar', barMaxWidth: 26, data: trend.value.months.map((m) => m.observation) },
    ],
  })
  trendChart.off('click')
  trendChart.on('click', (params) => {
    if (params.componentType === 'series' && typeof params.name === 'string') void drillTrend(params.name)
  })
}

// ---------- ② TOP10（前十）页签 ----------

const repeatFilter = reactive({
  range: null as RangeValue,
  departmentId: '' as number | '',
  auditType: '',
  category: '',
})
const repeat = ref<RepeatTopResult | null>(null)
const repeatLoading = ref(false)
const repeatError = ref<string | null>(null)
const repeatDrillItem = ref<{ itemId: number; clauseNo: string } | null>(null)
const repeatDetail = ref<{ items: AnalysisIssueRow[]; total: number } | null>(null)

function repeatQuery(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    discoveredFrom: repeatFilter.range?.[0] || undefined,
    discoveredTo: repeatFilter.range?.[1] || undefined,
    departmentId: repeatFilter.departmentId || undefined,
    auditType: repeatFilter.auditType || undefined,
    category: repeatFilter.category || undefined,
    ...extra,
  }
}

async function loadRepeat() {
  repeatLoading.value = true
  try {
    repeat.value = await $fetch<RepeatTopResult>('/api/analysis/repeat-top', { query: repeatQuery() })
    repeatError.value = null
    repeatDrillItem.value = null
    repeatDetail.value = null
    await renderRepeatChart()
  } catch (err) {
    repeatError.value = errorReason(err, 'TOP10（前十）统计加载失败，请稍后重试')
  } finally {
    repeatLoading.value = false
  }
}

async function drillRepeat(row: { standardItemId: number; clauseNo: string }) {
  repeatDrillItem.value = { itemId: row.standardItemId, clauseNo: row.clauseNo }
  try {
    repeatDetail.value = await $fetch<{ items: AnalysisIssueRow[]; total: number }>('/api/analysis/repeat-top/issues', {
      query: repeatQuery({ itemId: row.standardItemId }),
    })
  } catch (err) {
    ElMessage.error(errorReason(err, 'TOP10（前十）明细加载失败'))
  }
}

const repeatChartEl = ref<HTMLDivElement | null>(null)
let repeatChart: import('echarts').ECharts | null = null

async function renderRepeatChart() {
  await nextTick() // 等模板把容器渲染出来再初始化（隐藏容器拿不到尺寸）
  if (!repeat.value || !repeatChartEl.value) return
  const echarts = await ensureEcharts()
  repeatChart ??= echarts.init(repeatChartEl.value)
  const rows = [...repeat.value.rows].reverse() // 横向条形：榜首在顶
  repeatChart.setOption({
    color: CHART_COLORS,
    tooltip: {
      trigger: 'axis',
      axisTooltip: { trigger: 'axis' },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params]
        const first = list[0] as { dataIndex?: number }
        const row = repeat.value?.rows[first.dataIndex ?? 0]
        if (!row) return ''
        return [
          `<b>${row.clauseNo}</b>（${row.disciplineName}（${row.disciplineCode}））`,
          `涉及任务数：${row.taskCount}`,
          `问题次数：${row.issueCount}`,
          `首次发现：${row.firstDiscoveredOn}；最近发现：${row.lastDiscoveredOn}`,
          '点击条形查看该条款的问题明细',
        ].join('<br/>')
      },
    },
    grid: { left: 90, right: 40, top: 16, bottom: 32 },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: rows.map((r) => r.clauseNo) },
    series: [{
      name: '涉及任务数',
      type: 'bar',
      barMaxWidth: 18,
      data: rows.map((r) => r.taskCount),
      label: { show: true, position: 'right' },
    }],
  })
  repeatChart.off('click')
  repeatChart.on('click', (params) => {
    const row = repeat.value?.rows[params.dataIndex as number]
    if (row) void drillRepeat(row)
  })
}

// ---------- ③ 关闭天数页签 ----------

const closingFilter = reactive({
  category: 'finding' as 'finding' | 'observation',
  range: null as RangeValue,
  departmentId: '' as number | '',
  auditType: '',
  sourceType: '',
})
const closing = ref<ClosingStatsResult | null>(null)
const closingLoading = ref(false)
const closingError = ref<string | null>(null)
const closingDetail = ref<{ items: Array<AnalysisIssueRow & { days: number }>; total: number } | null>(null)
const closingDetailOpen = ref(false)

function closingQuery(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    category: closingFilter.category,
    closedFrom: closingFilter.range?.[0] || undefined,
    closedTo: closingFilter.range?.[1] || undefined,
    departmentId: closingFilter.departmentId || undefined,
    auditType: closingFilter.auditType || undefined,
    sourceType: closingFilter.sourceType || undefined,
    ...extra,
  }
}

async function loadClosing() {
  closingLoading.value = true
  try {
    closing.value = await $fetch<ClosingStatsResult>('/api/analysis/closing', { query: closingQuery() })
    closingError.value = null
    closingDetail.value = null
    closingDetailOpen.value = false
    await renderBacklogChart()
  } catch (err) {
    closingError.value = errorReason(err, '关闭天数统计加载失败，请稍后重试')
  } finally {
    closingLoading.value = false
  }
}

async function loadClosingDetail() {
  try {
    closingDetail.value = await $fetch<{ items: Array<AnalysisIssueRow & { days: number }>; total: number }>(
      '/api/analysis/closing/issues',
      { query: closingQuery() },
    )
    closingDetailOpen.value = true
  } catch (err) {
    ElMessage.error(errorReason(err, '关闭明细加载失败'))
  }
}

const backlogChartEl = ref<HTMLDivElement | null>(null)
let backlogChart: import('echarts').ECharts | null = null

async function renderBacklogChart() {
  await nextTick() // 等模板把容器渲染出来再初始化（隐藏容器拿不到尺寸）
  if (!closing.value || !backlogChartEl.value) return
  const echarts = await ensureEcharts()
  backlogChart ??= echarts.init(backlogChartEl.value)
  const rows = [...closing.value.backlog].reverse()
  backlogChart.setOption({
    color: CHART_COLORS,
    tooltip: { trigger: 'axis' },
    legend: { data: ['未关闭', '其中已逾期'], top: 0 },
    grid: { left: 110, right: 32, top: 36, bottom: 28 },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: rows.map((r) => r.departmentName ?? '（未指定单位）') },
    series: [
      { name: '未关闭', type: 'bar', stack: 'open', barMaxWidth: 18, data: rows.map((r) => r.openCount - r.overdueCount) },
      { name: '其中已逾期', type: 'bar', stack: 'open', barMaxWidth: 18, data: rows.map((r) => r.overdueCount) },
    ],
  })
}

// ---------- ④ 覆盖率页签 ----------

const coverageParams = reactive({
  periodId: '' as number | '',
  cutoffOn: '',
  disciplines: [] as string[],
})
const periods = ref<AnalysisPeriodOption[]>([])
const coverage = ref<CoverageViewResult | null>(null)
const coverageLoading = ref(false)
const coverageError = ref<string | null>(null)
const coverageItemCategory = ref<'uncovered' | 'all'>('uncovered')
const coverageItems = ref<{ items: CoverageDetailRow[]; total: number } | null>(null)

const DISCIPLINE_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'ORG', label: 'ORG（组织）' },
  { code: 'FLT', label: 'FLT（飞行）' },
  { code: 'DSP', label: 'DSP（签派）' },
  { code: 'MNT', label: 'MNT（维修）' },
  { code: 'GRH', label: 'GRH（地面保障）' },
  { code: 'CGO', label: 'CGO（货运）' },
  { code: 'SEC', label: 'SEC（安保）' },
]

function coverageQuery(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    periodId: coverageParams.periodId || undefined,
    cutoffOn: coverageParams.cutoffOn || undefined,
    disciplines: coverageParams.disciplines.length ? coverageParams.disciplines.join(',') : undefined,
    ...extra,
  }
}

async function loadPeriods() {
  const res = await $fetch<{ items: AnalysisPeriodOption[] }>('/api/analysis/coverage/periods')
  periods.value = res.items
  if (coverageParams.periodId === '' && res.items.length) {
    // 缺省选最后一个 active（在用）注册期；没有 active 时退最后一个（旧期重算也是合法场景）
    const active = res.items.filter((p) => p.status === 'active')
    coverageParams.periodId = (active[active.length - 1] ?? res.items[res.items.length - 1])!.periodId
  }
}

async function loadCoverage() {
  if (coverageParams.periodId === '') {
    coverageError.value = '请先选择注册期'
    return
  }
  coverageLoading.value = true
  try {
    coverage.value = await $fetch<CoverageViewResult>('/api/analysis/coverage', { query: coverageQuery() })
    coverageError.value = null
    coverageItems.value = null
    await renderCoverageChart()
  } catch (err) {
    coverageError.value = errorReason(err, '覆盖率统计加载失败，请稍后重试')
  } finally {
    coverageLoading.value = false
  }
}

async function loadCoverageItems(category: 'uncovered' | 'all') {
  coverageItemCategory.value = category
  try {
    coverageItems.value = await $fetch<{ items: CoverageDetailRow[]; total: number }>('/api/analysis/coverage/items', {
      query: coverageQuery({ category }),
    })
  } catch (err) {
    ElMessage.error(errorReason(err, '覆盖率明细加载失败'))
  }
}

const coverageChartEl = ref<HTMLDivElement | null>(null)
let coverageChart: import('echarts').ECharts | null = null

async function renderCoverageChart() {
  await nextTick() // 等模板把容器渲染出来再初始化（隐藏容器拿不到尺寸）
  if (!coverage.value || !coverageChartEl.value) return
  const echarts = await ensureEcharts()
  coverageChart ??= echarts.init(coverageChartEl.value)
  const groups = coverage.value.groups
  coverageChart.setOption({
    color: [CHART_COLORS[0]!, CHART_COLORS[2]!, CHART_COLORS[5]!],
    tooltip: {
      trigger: 'axis',
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params]
        const first = list[0] as { dataIndex?: number }
        const group = groups[first.dataIndex ?? 0]
        if (!group) return ''
        return [
          `<b>${group.disciplineName}（${group.disciplineCode}）</b>`,
          `条款总数：${group.totalTargets}；适用：${group.applicable}；有效不适用：${group.validNotApplicable}`,
          `已审适用：${group.auditedApplicable}；未覆盖：${group.uncovered}；不符合：${group.nonconforming}`,
          `覆盖率：${group.coverageLabel}`,
        ].join('<br/>')
      },
    },
    legend: { data: ['已审适用', '未覆盖', '有效不适用'], top: 0 },
    grid: { left: 110, right: 32, top: 36, bottom: 28 },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: groups.map((g) => `${g.disciplineName}（${g.disciplineCode}）`) },
    series: [
      { name: '已审适用', type: 'bar', stack: 'total', barMaxWidth: 18, data: groups.map((g) => g.auditedApplicable) },
      { name: '未覆盖', type: 'bar', stack: 'total', barMaxWidth: 18, data: groups.map((g) => g.uncovered) },
      { name: '有效不适用', type: 'bar', stack: 'total', barMaxWidth: 18, data: groups.map((g) => g.validNotApplicable) },
    ],
  })
}

// ---------- 页签激活（懒加载：数据一次、图表每次激活重渲染——隐藏容器初始化拿不到尺寸） ----------

async function activatePane(pane: PaneName) {
  await nextTick()
  if (pane === 'trend') {
    if (!paneLoaded.value.trend) { paneLoaded.value.trend = true; await loadTrend() }
    else trendChart?.resize()
  } else if (pane === 'repeat') {
    if (!paneLoaded.value.repeat) { paneLoaded.value.repeat = true; await loadRepeat() }
    else repeatChart?.resize()
  } else if (pane === 'closing') {
    if (!paneLoaded.value.closing) { paneLoaded.value.closing = true; await loadClosing() }
    else backlogChart?.resize()
  } else {
    if (!paneLoaded.value.coverage) {
      paneLoaded.value.coverage = true
      try {
        await loadPeriods()
        await loadCoverage()
      } catch (err) {
        coverageError.value = errorReason(err, '注册期清单加载失败，请稍后重试')
      }
    } else coverageChart?.resize()
  }
}

watch(activeTab, (pane) => { void activatePane(pane) })
onMounted(() => { void activatePane(activeTab.value) })

const onResize = () => { trendChart?.resize(); repeatChart?.resize(); backlogChart?.resize(); coverageChart?.resize() }
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  trendChart?.dispose()
  repeatChart?.dispose()
  backlogChart?.dispose()
  coverageChart?.dispose()
})
onMounted(() => { window.addEventListener('resize', onResize) })

/** 逐页签刷新（重新取数——「今天」与现算口径随刷新更新） */
function refreshPane() {
  if (activeTab.value === 'trend') void loadTrend()
  else if (activeTab.value === 'repeat') void loadRepeat()
  else if (activeTab.value === 'closing') void loadClosing()
  else void loadCoverage()
}

/** 问题明细行 → 详情页（台账深链：有条款编号按条款检索，否则按任务过滤——ANALYSIS-04「进一步打开」） */
function issueRoute(row: AnalysisIssueRow): string {
  return row.clauseNo ? `/issues?clauseNo=${encodeURIComponent(row.clauseNo)}` : `/issues?taskId=${row.taskId}`
}

/** 模板用的跳转动作（navigateTo 在 setup 作用域，模板里经这两个小函数走） */
function goIssue(row: AnalysisIssueRow) { void navigateTo(issueRoute(row)) }
function goAssessment(executionId: number) { void navigateTo(`/execution/assessment?id=${executionId}`) }

// ---------- 明细导出（ANALYSIS-05：需 report.export——无权不显示按钮；接口另有 403 闸） ----------

const exporting = ref(false)
async function exportDetail() {
  if (exporting.value || !auth.can('report.export')) return
  exporting.value = true
  try {
    const panel = activeTab.value
    const query = panel === 'trend' ? trendQuery()
      : panel === 'repeat' ? repeatQuery()
        : panel === 'closing' ? closingQuery()
          : coverageQuery()
    const response = await fetch(`/api/analysis/export?panel=${panel}&${new URLSearchParams(
      Object.entries(query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]),
    ).toString()}`)
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { message?: string } | null
      ElMessage.error(body?.message ?? `导出失败（${response.status}）`)
      return
    }
    const blob = await response.blob()
    // 文件名优先取响应头的编码形式；取不到时按面板起一个（内容不受影响）
    const disposition = response.headers.get('Content-Disposition') ?? ''
    const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1]
    const fileName = encoded ? decodeURIComponent(encoded) : `数据分析看板明细-${panel}.xlsx`
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = fileName
    link.click()
    URL.revokeObjectURL(link.href)
    ElMessage.success('明细已导出（全部授权明细，不限当前分页；口径说明在文件头）')
  } catch (err) {
    ElMessage.error(errorReason(err, '导出失败，请稍后重试'))
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="analysis-page">
    <div class="page-head">
      <h2>数据分析看板</h2>
      <span class="muted">按当前库现算（不建统计台账）；每页头部给出统计口径、统计截至日期与数据范围</span>
      <el-button size="small" class="push" @click="refreshPane">刷新</el-button>
    </div>

    <el-tabs v-model="activeTab" class="pane-tabs">
      <!-- ① 不符合项趋势 -->
      <el-tab-pane label="不符合项趋势" name="trend">
        <el-alert v-if="trendError" type="error" :closable="false" :title="trendError" class="pane-alert" />
        <div v-if="trend" class="caliber-bar">
          <p><b>统计口径：</b>{{ trend.caliber.method }}</p>
          <p><b>统计条件：</b>{{ trend.caliber.condition }}；<b>统计截至：</b>{{ trend.asOf }}（现算时间）</p>
          <p><b>数据来源：</b>{{ trend.caliber.source }}；撤销问题 {{ trend.totals.withdrawnCount }} 条（单独计数、不入趋势）</p>
        </div>
        <div class="filter-bar">
          <el-date-picker v-model="trendFilter.range" type="daterange" value-format="YYYY-MM-DD" range-separator="至"
            start-placeholder="发现起始日" end-placeholder="发现截止日" style="width: 250px" />
          <el-select v-model="trendFilter.departmentId" style="width: 170px" placeholder="责任单位" clearable filterable>
            <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
          </el-select>
          <el-select v-model="trendFilter.auditType" style="width: 150px" placeholder="审计类型" clearable>
            <el-option v-for="(label, code) in AUDIT_TYPE_OPTIONS" :key="code" :value="code" :label="label" />
          </el-select>
          <el-select v-model="trendFilter.category" style="width: 110px" placeholder="类别" clearable>
            <el-option label="发现项" value="finding" />
            <el-option label="观察项" value="observation" />
          </el-select>
          <el-select v-model="trendFilter.sourceType" style="width: 120px" placeholder="检查项来源" clearable>
            <el-option label="标准项" value="standard" />
            <el-option label="内部项" value="internal" />
            <el-option label="临时项" value="temporary" />
          </el-select>
          <el-button size="small" type="primary" :loading="trendLoading" @click="loadTrend()">筛选</el-button>
          <el-button v-if="auth.can('report.export')" size="small" :loading="exporting" @click="exportDetail()">
            导出明细（Excel（表格软件格式））
          </el-button>
          <span class="muted push">发现项 {{ trend?.totals.finding ?? '—' }} · 观察项 {{ trend?.totals.observation ?? '—' }} · 合计 {{ trend?.totals.total ?? '—' }}</span>
        </div>
        <el-alert v-if="trend?.empty" type="info" :closable="false" class="pane-alert" :title="trend.emptyReason ?? '当前筛选条件下无样本'" />
        <div v-show="trend && !trend.empty" ref="trendChartEl" class="chart" />
        <p class="muted chart-note">点击柱形下钻该月的问题明细（图表与排名支持下钻——ANALYSIS-04）。</p>

        <section v-if="trendDetail" class="block">
          <div class="block-head">
            <h3>月度明细{{ trendDrillMonth ? `（${trendDrillMonth}，共 ${trendDetail.total} 条）` : '' }}</h3>
            <el-button link size="small" @click="trendDetail = null; trendDrillMonth = null">收起</el-button>
          </div>
          <el-table :data="trendDetail.items" border size="small" empty-text="该月没有符合筛选的问题">
            <el-table-column label="问题编号" width="200" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).number }}</template>
            </el-table-column>
            <el-table-column label="类别" width="80">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).categoryLabel }}</template>
            </el-table-column>
            <el-table-column label="发现日期" width="110">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).discoveredOn }}</template>
            </el-table-column>
            <el-table-column label="办理状态" width="90">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).statusLabel }}</template>
            </el-table-column>
            <el-table-column label="责任单位" min-width="130" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).departmentName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="任务" min-width="180" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).taskCode }} {{ (row as AnalysisIssueRow).taskName }}</template>
            </el-table-column>
            <el-table-column label="条款/检查项" width="130" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).clauseNo ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="操作" width="70" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="goIssue(row as AnalysisIssueRow)">详情</el-button>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </el-tab-pane>

      <!-- ② 重复问题 TOP10（前十） -->
      <el-tab-pane label="重复问题 TOP10（前十）" name="repeat">
        <el-alert type="warning" :closable="false" class="pane-alert"
          :title="`「${REPEAT_CANDIDATE_NOTICE}」——同一条款跨任务出现只构成候选，须经人工确认后再并入主题`" />
        <el-alert v-if="repeatError" type="error" :closable="false" :title="repeatError" class="pane-alert" />
        <div v-if="repeat" class="caliber-bar">
          <p><b>统计口径：</b>{{ repeat.caliber.method }}</p>
          <p><b>统计条件：</b>{{ repeat.caliber.condition }}；<b>统计截至：</b>{{ repeat.asOf }}（现算时间）</p>
          <p><b>数据来源：</b>{{ repeat.caliber.source }}；重复候选共 {{ repeat.candidateTotal }} 条（榜单取前 10）</p>
        </div>
        <div class="filter-bar">
          <el-date-picker v-model="repeatFilter.range" type="daterange" value-format="YYYY-MM-DD" range-separator="至"
            start-placeholder="发现起始日" end-placeholder="发现截止日" style="width: 250px" />
          <el-select v-model="repeatFilter.departmentId" style="width: 170px" placeholder="责任单位" clearable filterable>
            <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
          </el-select>
          <el-select v-model="repeatFilter.auditType" style="width: 150px" placeholder="审计类型" clearable>
            <el-option v-for="(label, code) in AUDIT_TYPE_OPTIONS" :key="code" :value="code" :label="label" />
          </el-select>
          <el-select v-model="repeatFilter.category" style="width: 110px" placeholder="类别" clearable>
            <el-option label="发现项" value="finding" />
            <el-option label="观察项" value="observation" />
          </el-select>
          <el-button size="small" type="primary" :loading="repeatLoading" @click="loadRepeat()">筛选</el-button>
          <el-button v-if="auth.can('report.export')" size="small" :loading="exporting" @click="exportDetail()">
            导出全部候选（Excel（表格软件格式））
          </el-button>
        </div>
        <el-alert v-if="repeat?.empty" type="info" :closable="false" class="pane-alert" :title="repeat.emptyReason ?? '当前筛选条件下无候选'" />
        <template v-if="repeat && !repeat.empty">
          <div ref="repeatChartEl" class="chart" />
          <section class="block">
            <div class="block-head">
              <h3>重复候选榜单（前 10）</h3>
              <span class="muted">按涉及任务数、问题次数降序</span>
            </div>
            <el-table :data="repeat.rows" border size="small" empty-text="没有构成重复候选的标准条款">
              <el-table-column label="标准条款" width="130">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).clauseNo }}</template>
              </el-table-column>
              <el-table-column label="专业" width="80">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).disciplineName }}（{{ (row as RepeatTopResult['rows'][number]).disciplineCode }}）</template>
              </el-table-column>
              <el-table-column label="涉及任务数" width="110" sortable :sort-method="(a: RepeatTopResult['rows'][number], b: RepeatTopResult['rows'][number]) => a.taskCount - b.taskCount">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).taskCount }}</template>
              </el-table-column>
              <el-table-column label="问题次数" width="100" sortable :sort-method="(a: RepeatTopResult['rows'][number], b: RepeatTopResult['rows'][number]) => a.issueCount - b.issueCount">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).issueCount }}</template>
              </el-table-column>
              <el-table-column label="首次发现" width="110">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).firstDiscoveredOn }}</template>
              </el-table-column>
              <el-table-column label="最近发现" width="110">
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).lastDiscoveredOn }}</template>
              </el-table-column>
              <el-table-column label="涉及任务" min-width="240" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as RepeatTopResult['rows'][number]).taskCodes.join('、') }}</template>
              </el-table-column>
              <el-table-column label="操作" width="70" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" size="small" @click="drillRepeat(row as RepeatTopResult['rows'][number])">明细</el-button>
                </template>
              </el-table-column>
            </el-table>
          </section>
        </template>
        <section v-if="repeatDetail" class="block">
          <div class="block-head">
            <h3>条款明细{{ repeatDrillItem ? `（${repeatDrillItem.clauseNo} 跨任务，共 ${repeatDetail.total} 条）` : '' }}</h3>
            <el-button link size="small" @click="repeatDetail = null; repeatDrillItem = null">收起</el-button>
          </div>
          <el-table :data="repeatDetail.items" border size="small" empty-text="该条款在当前筛选域内没有问题行">
            <el-table-column label="问题编号" width="200" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).number }}</template>
            </el-table-column>
            <el-table-column label="类别" width="80">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).categoryLabel }}</template>
            </el-table-column>
            <el-table-column label="发现日期" width="110">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).discoveredOn }}</template>
            </el-table-column>
            <el-table-column label="办理状态" width="90">
              <template #default="{ row }">{{ (row as AnalysisIssueRow).statusLabel }}</template>
            </el-table-column>
            <el-table-column label="责任单位" min-width="130" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).departmentName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="任务" min-width="180" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as AnalysisIssueRow).taskCode }} {{ (row as AnalysisIssueRow).taskName }}</template>
            </el-table-column>
            <el-table-column label="操作" width="70" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="goIssue(row as AnalysisIssueRow)">详情</el-button>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </el-tab-pane>

      <!-- ③ 平均关闭天数与整改关闭率 -->
      <el-tab-pane label="平均关闭天数与整改关闭率" name="closing">
        <el-alert v-if="closingError" type="error" :closable="false" :title="closingError" class="pane-alert" />
        <div v-if="closing" class="caliber-bar">
          <p><b>统计口径：</b>{{ closing.caliber.method }}</p>
          <p><b>统计条件：</b>{{ closing.caliber.condition }}；<b>统计截至：</b>{{ closing.asOf }}（现算时间）</p>
          <p><b>数据来源：</b>{{ closing.caliber.source }}</p>
        </div>
        <div class="filter-bar">
          <el-radio-group v-model="closingFilter.category" @change="loadClosing()">
            <el-radio-button value="finding">发现项（默认）</el-radio-button>
            <el-radio-button value="observation">观察项</el-radio-button>
          </el-radio-group>
          <el-date-picker v-model="closingFilter.range" type="daterange" value-format="YYYY-MM-DD" range-separator="至"
            start-placeholder="关闭起始日" end-placeholder="关闭截止日" style="width: 250px" />
          <el-select v-model="closingFilter.departmentId" style="width: 170px" placeholder="责任单位" clearable filterable>
            <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
          </el-select>
          <el-select v-model="closingFilter.auditType" style="width: 150px" placeholder="审计类型" clearable>
            <el-option v-for="(label, code) in AUDIT_TYPE_OPTIONS" :key="code" :value="code" :label="label" />
          </el-select>
          <el-select v-model="closingFilter.sourceType" style="width: 120px" placeholder="检查项来源" clearable>
            <el-option label="标准项" value="standard" />
            <el-option label="内部项" value="internal" />
            <el-option label="临时项" value="temporary" />
          </el-select>
          <el-button size="small" type="primary" :loading="closingLoading" @click="loadClosing()">筛选</el-button>
          <el-button v-if="auth.can('report.export')" size="small" :loading="exporting" @click="exportDetail()">
            导出明细（Excel（表格软件格式））
          </el-button>
        </div>
        <el-alert v-if="closing?.empty" type="info" :closable="false" class="pane-alert" :title="closing.emptyReason ?? '当前筛选条件下无样本'" />
        <div v-if="closing" class="stat-cards">
          <div class="stat-card">
            <span class="stat-count">{{ closing.avg.avgDays ?? '—' }}</span>
            <span class="stat-label">平均关闭天数（自然日）</span>
            <span class="stat-sub">样本 {{ closing.avg.count }} 条{{ closing.avg.count ? `（最短 ${closing.avg.minDays} · 最长 ${closing.avg.maxDays}）` : '' }}</span>
          </div>
          <div class="stat-card">
            <span class="stat-count">{{ closing.rate.label }}</span>
            <span class="stat-label">整改关闭率</span>
            <span class="stat-sub">已关闭 {{ closing.rate.closed }} /（已关闭 {{ closing.rate.closed }}＋未关闭 {{ closing.rate.open }}）——当前状态现算</span>
          </div>
          <div class="stat-card" :class="{ 'stat-overdue': closing.openNow.overdue > 0 }">
            <span class="stat-count">{{ closing.openNow.total }}</span>
            <span class="stat-label">当前未关闭（不入均值）</span>
            <span class="stat-sub">其中已逾期 {{ closing.openNow.overdue }} 条</span>
          </div>
        </div>
        <div v-if="closing && closing.backlog.length" class="two-col">
          <section class="block">
            <div class="block-head"><h3>积压（按责任单位）</h3></div>
            <div ref="backlogChartEl" class="chart chart-short" />
            <el-table :data="closing.backlog" border size="small" class="backlog-table" empty-text="当前没有未关闭问题">
              <el-table-column label="责任单位" min-width="140" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as ClosingStatsResult['backlog'][number]).departmentName ?? '（未指定单位）' }}</template>
              </el-table-column>
              <el-table-column label="未关闭" width="90">
                <template #default="{ row }">{{ (row as ClosingStatsResult['backlog'][number]).openCount }}</template>
              </el-table-column>
              <el-table-column label="其中已逾期" width="100">
                <template #default="{ row }">
                  <span :class="{ 'days-late': (row as ClosingStatsResult['backlog'][number]).overdueCount > 0 }">
                    {{ (row as ClosingStatsResult['backlog'][number]).overdueCount }}
                  </span>
                </template>
              </el-table-column>
            </el-table>
          </section>
          <section class="block">
            <div class="block-head">
              <h3>已关闭明细（均值样本）</h3>
              <el-button link size="small" @click="loadClosingDetail()">{{ closingDetailOpen ? '重新取数' : '查看明细' }}</el-button>
            </div>
            <el-table v-if="closingDetail" :data="closingDetail.items.slice(0, 50)" border size="small"
              :empty-text="`该筛选域内没有已关闭的${closing.categoryLabel}`">
              <el-table-column label="问题编号" width="190" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as AnalysisIssueRow).number }}</template>
              </el-table-column>
              <el-table-column label="发现日期" width="105">
                <template #default="{ row }">{{ (row as AnalysisIssueRow).discoveredOn }}</template>
              </el-table-column>
              <el-table-column label="关闭日期" width="105">
                <template #default="{ row }">{{ (row as AnalysisIssueRow).closedOn }}</template>
              </el-table-column>
              <el-table-column label="关闭天数" width="90">
                <template #default="{ row }">{{ (row as AnalysisIssueRow & { days: number }).days }}</template>
              </el-table-column>
              <el-table-column label="责任单位" min-width="120" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as AnalysisIssueRow).departmentName ?? '—' }}</template>
              </el-table-column>
              <el-table-column label="操作" width="70" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" size="small" @click="goIssue(row as AnalysisIssueRow)">详情</el-button>
                </template>
              </el-table-column>
            </el-table>
            <p v-else class="muted block-note">点「查看明细」载入均值样本的逐条关闭记录（含关闭天数；页面显示前 50 条，导出为全部授权明细）。</p>
          </section>
        </div>
      </el-tab-pane>

      <!-- ④ 审计覆盖率 -->
      <el-tab-pane label="审计覆盖率" name="coverage">
        <el-alert v-if="coverageError" type="error" :closable="false" :title="coverageError" class="pane-alert" />
        <el-alert v-if="coverage?.libraryNotice" type="warning" :closable="false" class="pane-alert" :title="coverage.libraryNotice" />
        <div v-if="coverage" class="caliber-bar">
          <p><b>统计口径：</b>适用＝条款总数−有效不适用；已审＝存在有效评估且非有效不适用的去重条款（有效不符合也属已审——已审不等于符合）；覆盖率＝已审适用/适用；空分母显示「—（无适用条款）」；临时项与公司内部项不混入标准条款分母</p>
          <p><b>统计条件：</b>注册期 {{ coverage.context.periodCode }}（{{ coverage.context.startsOn }} 至 {{ coverage.context.endsOn }}）；目标版本 {{ coverage.context.standardVersionCode }}；统计截止日 {{ coverage.context.cutoffOn }}；专业范围 {{ coverage.context.disciplines.join('、') }}；统计截至（现算）{{ coverage.issueStateCapturedAt }}</p>
          <p><b>数据来源：</b>CR（符合性报告）取数与覆盖引擎（与报告汇编同一份取数）；问题状态取数时间为现算时刻</p>
        </div>
        <div class="filter-bar">
          <el-select v-model="coverageParams.periodId" style="width: 260px" placeholder="注册期（必选）" filterable>
            <el-option v-for="p in periods" :key="p.periodId" :value="p.periodId"
              :label="`${p.code} ${p.name}（${p.standardVersionCode}，${p.status === 'active' ? '在用' : '历史'}）`" />
          </el-select>
          <el-date-picker v-model="coverageParams.cutoffOn" type="date" value-format="YYYY-MM-DD" placeholder="统计截止日（缺省今天）" style="width: 200px" />
          <el-select v-model="coverageParams.disciplines" style="width: 240px" placeholder="专业范围（缺省注册期范围）" multiple collapse-tags clearable>
            <el-option v-for="d in DISCIPLINE_OPTIONS" :key="d.code" :value="d.code" :label="d.label" />
          </el-select>
          <el-button size="small" type="primary" :loading="coverageLoading" @click="loadCoverage()">取数</el-button>
          <el-button v-if="auth.can('report.export')" size="small" :loading="exporting" @click="exportDetail()">
            导出明细（Excel（表格软件格式））
          </el-button>
        </div>
        <el-alert v-if="coverage && !coverage.libraryNotice" type="info" :closable="false" class="pane-alert"
          title="当前标准库已覆盖全部适用专业分册" />
        <div v-if="coverage" class="stat-cards">
          <div class="stat-card">
            <span class="stat-count">{{ coverage.overall.coverageLabel }}</span>
            <span class="stat-label">条款覆盖率（整体）</span>
            <span class="stat-sub">已审适用 {{ coverage.overall.auditedApplicable }} / 适用 {{ coverage.overall.applicable }}（有效不适用 {{ coverage.overall.validNotApplicable }} 双排除）</span>
          </div>
          <div class="stat-card">
            <span class="stat-count">{{ coverage.overall.uncovered }}</span>
            <span class="stat-label">未覆盖条款</span>
            <span class="stat-sub">适用条款中无被采用有效评估者</span>
          </div>
          <div class="stat-card">
            <span class="stat-count">{{ coverage.overall.nonconforming }}</span>
            <span class="stat-label">不符合条款</span>
            <span class="stat-sub">被采用评估结论为不符合（仍属已审）</span>
          </div>
        </div>
        <div v-if="coverage && coverage.groups.length" ref="coverageChartEl" class="chart" />
        <el-alert v-if="coverage" type="info" :closable="false" class="pane-alert">
          <template #title>{{ coverage.supplementHint }}——<NuxtLink to="/plans/annual" class="link">前往计划编制新建专项条目</NuxtLink>（补审经人工安排，不自动生成任务——设计 8.4）</template>
        </el-alert>
        <section class="block">
          <div class="block-head">
            <h3>条款明细</h3>
            <div>
              <el-button size="small" :type="coverageItemCategory === 'uncovered' ? 'primary' : 'default'" @click="loadCoverageItems('uncovered')">未覆盖条款查询</el-button>
              <el-button size="small" :type="coverageItemCategory === 'all' ? 'primary' : 'default'" @click="loadCoverageItems('all')">全部条款（含最近有效评估追溯）</el-button>
            </div>
          </div>
          <el-table v-if="coverageItems" :data="coverageItems.items.slice(0, 100)" border size="small"
            :empty-text="coverageItemCategory === 'uncovered' ? '该专业范围内没有未覆盖条款' : '没有条款行'">
            <el-table-column label="条款" width="130">
              <template #default="{ row }">{{ (row as CoverageDetailRow).targetItemCode }}</template>
            </el-table-column>
            <el-table-column label="专业" width="110">
              <template #default="{ row }">{{ (row as CoverageDetailRow).disciplineName }}（{{ (row as CoverageDetailRow).disciplineCode }}）</template>
            </el-table-column>
            <el-table-column label="子部分" width="90">
              <template #default="{ row }">{{ (row as CoverageDetailRow).subsectionCode }}</template>
            </el-table-column>
            <el-table-column label="覆盖归类" width="110">
              <template #default="{ row }">
                <el-tag size="small" :type="(row as CoverageDetailRow).category === 'uncovered' ? 'danger' : (row as CoverageDetailRow).category === 'valid_not_applicable' ? 'info' : 'success'">
                  {{ (row as CoverageDetailRow).categoryLabel }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="最近有效评估结论" width="150">
              <template #default="{ row }">{{ (row as CoverageDetailRow).conclusionLabel ?? '—（未覆盖）' }}</template>
            </el-table-column>
            <el-table-column label="评估日期" width="105">
              <template #default="{ row }">{{ (row as CoverageDetailRow).assessedOn ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="审计员（分工人）" width="130" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as CoverageDetailRow).assigneeName ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="任务" width="180" show-overflow-tooltip>
              <template #default="{ row }">{{ (row as CoverageDetailRow).taskCode ?? '—' }}</template>
            </el-table-column>
            <el-table-column label="未关闭问题" width="95">
              <template #default="{ row }">{{ (row as CoverageDetailRow).openRelatedIssues }}</template>
            </el-table-column>
            <el-table-column label="操作" width="80" fixed="right">
              <template #default="{ row }">
                <el-button v-if="(row as CoverageDetailRow).executionId !== null" link type="primary" size="small"
                  @click="goAssessment((row as CoverageDetailRow).executionId!)">评估</el-button>
                <span v-else class="muted">—</span>
              </template>
            </el-table-column>
          </el-table>
          <p v-else class="muted block-note">点「未覆盖条款查询」或「全部条款」载入明细（页面显示前 100 行；导出为全部授权明细——ANALYSIS-05）。</p>
        </section>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>


<style scoped>
.analysis-page { display: flex; flex-direction: column; gap: 10px; }
.page-head { display: flex; align-items: baseline; gap: 10px; }
.page-head h2 { margin: 0; font-size: 18px; }
.push { margin-left: auto; }
.link { color: var(--el-color-primary); text-decoration: none; }
.muted { color: #909399; font-size: 12px; }
.pane-tabs { background: #fff; border: 1px solid #e4e7ed; border-radius: 4px; padding: 14px; }
/* 页签头交给框架页签条（见脚本里 activeTab 的说明） */
.pane-tabs :deep(.el-tabs__header) { display: none; }
.pane-alert { margin-bottom: 8px; }
.caliber-bar {
  border: 1px dashed #b3d4ea; border-radius: 4px; background: #f4f9fd;
  padding: 8px 12px; margin-bottom: 10px;
}
.caliber-bar p { margin: 2px 0; font-size: 12px; color: #5a6d7b; line-height: 1.7; }
.caliber-bar b { color: #006da6; font-weight: 600; }
.filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; }
.chart { width: 100%; height: 320px; }
.chart-short { height: 220px; margin-bottom: 8px; }
.chart-note { margin: 4px 0 8px; }
.stat-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-bottom: 10px; }
.stat-card {
  display: flex; flex-direction: column; gap: 2px; padding: 12px 14px;
  border: 1px solid #d8e6f0; border-radius: 4px; background: linear-gradient(180deg, #f7fbfe 0%, #fff 100%);
}
.stat-card .stat-count { font-size: 24px; font-weight: 700; color: #006da6; }
.stat-card .stat-label { font-size: 13px; color: #303133; }
.stat-card .stat-sub { font-size: 11px; color: #909399; line-height: 1.6; }
.stat-card.stat-overdue .stat-count { color: #c0392b; }
.two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
@media (max-width: 1100px) { .two-col { grid-template-columns: 1fr; } }
.block { border: 1px solid #e4e7ed; border-radius: 4px; padding: 10px 12px; background: #fff; }
.block-head { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.block-head h3 { margin: 0; font-size: 14px; color: #006da6; }
.backlog-table { margin-top: 4px; }
.block-note { margin: 6px 0 0; }
.days-late { color: #c0392b; font-weight: 600; }
</style>
