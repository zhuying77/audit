<script setup lang="ts">
// 不符合项台账工作区（原 pages/issues/index.vue；2026-11-30 起按原型 m5（整改闭环）拆成五个页签共用：
// 不符合项台账、根因分析台账、根因分析审批、整改档案库、查询与追溯——view 参数决定标题、说明、预置筛选与列）。
// 不符合项台账页（M3（里程碑 3，整改闭环）工单 01，ISSUE-01—05；工单 02 起详情抽屉的「确认单」区块点亮、
// 工单 04 起「根因分析」区块点亮、工单 05 起「措施与执行」区块点亮——都是只读摘要，办理入口在整改办理页）：
// 列表＋八项筛选＋详情抽屉（事实、风险三值与矩阵快照、来源追溯、办理时间线）；验证占位随工单 06 点亮。
// 只读对全体登录用户开放（需求 4.1 节管理层/查询人员行：
// 读接口登录即可且全量）；撤销按钮按 ledger.manage 显示、确认单各动作按 confirmation.write /
// confirmation.sign / evidence.download 显示（服务端校验不依赖按钮显隐——签认的同树校验（D2）在服务端，
// 按钮照权限码显示）；来源差异「源评估已变化」由服务端现算（推导不写库——M2（里程碑 2，计划与执行）
// D21 移交的问题侧）。
import type { ConfirmationContentSnapshot, ConfirmationView } from '~~/server/utils/confirmation-service'
import type { ActionSummaryGroup } from '~~/server/utils/action-service'
import type { IssueDetail, IssueLedgerRow } from '~~/server/utils/issue-ledger-service'
import type { RootCauseSummary } from '~~/server/utils/issue-ledger-service'
import type { SmsRecordView } from '~~/server/utils/sms-integration-service'
import type { VerificationSummary } from '~~/server/utils/verification-service'
import type { OrgNode } from '~~/server/utils/user-service'
import type { TrackingView } from '~~/server/utils/tracking-service'
// 状态/类别/台账状态/确认单状态/验证单状态/SMS（安全管理体系）推送状态的中文词表从服务端单一来源导入
//（R04（第 4 轮）处置：原先页面手抄副本、口径易走样——照 execution-labels.ts／monthly.vue 先例收拢；
// 该模块零依赖，页面打包无服务端代码）
import {
  ALERT_ACTION_LABELS, issueCategoryLabel, issueStatusLabel, issueStatusType, ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_LABELS, ROOT_CAUSE_ACTION_LABELS, rootApprovalStatusType, rootCauseMethodLabel,
  SMS_ACTION_LABELS, smsIntegrationStatusLabel, smsIntegrationStatusType,
  verificationStatusLabel, verificationStatusType,
} from '~~/server/utils/issue-labels'
import { flattenOrgs } from '~/utils/org-tree'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

/** 库里的时间是零时区串，界面一律按中国时区显示（china-time.ts 同一口径）；空值显示「—」 */
const fmtTime = (value: string | null | undefined) => (value ? formatChinaTime(value) : '—')

/** 页签（原型 m5（整改闭环））：ledger＝不符合项台账、root＝根因分析台账、root-approval＝根因分析审批、
 *  archive＝整改档案库、trace＝查询与追溯 */
type LedgerView = 'ledger' | 'root' | 'root-approval' | 'archive' | 'trace'
const props = defineProps<{ view: LedgerView }>()

const VIEW_META: Record<LedgerView, { title: string; note: string }> = {
  ledger: {
    title: '不符合项台账',
    note: '发现项与观察项统一管理。只展示已入账问题（已撤销的保留展示；草稿由评估页管理）。来源差异由服务端现算：当前评估结论已不在不符合集合的问题标「源评估已变化」，未签认的可受控撤销，已签认或已进入整改的只保持并展示两边结论。',
  },
  root: {
    title: '根因分析台账',
    note: '发现项和观察项都须分析根因：整改责任人在「办理根因」里填报并提交，被审计单位负责人整体审批（通过后锁定）；观察项根因批准后由质量审计管理人员决定处置路径。默认只看根因阶段（根因分析中与待观察项处置），可取消勾选查看全部。',
  },
  'root-approval': {
    title: '根因分析审批',
    note: '已提交、等待被审计单位负责人审批的根因分析。审批（通过或退回）在「办理根因」中进行，分析过程、根因条目与历次审批意见随问题全程保存。',
  },
  archive: {
    title: '整改档案库',
    note: '问题关闭即归档，保留原始证据、签认、根因、措施与验证记录；自关闭日起保存不少于 3 年，到期不自动删除（清理、重开、更正须另行受控处置）。',
  },
  trace: {
    title: '查询与追溯',
    note: '按编号、事实关键词、任务、条款或责任单位查询；「全流程追溯」查看从检查评估、确认单、根因、措施到验证关闭的完整办理时间线，并可跳回原检查单。',
  },
}
const meta = computed(() => VIEW_META[props.view])
useHead({ title: () => meta.value.title })
const showRootColumn = computed(() => props.view === 'root' || props.view === 'root-approval')
const isArchive = computed(() => props.view === 'archive')

const auth = useAuthStore()
/** 撤销需台账管理权限（ledger.manage）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('ledger.manage'))
/** 确认单编制侧（confirmation.write）：编制、受控补充、同步来源、风险调整、上传附件、提交核对 */
const canPrepare = computed(() => auth.can('confirmation.write'))
/** 确认单核对与签认（confirmation.sign——另须与问题责任单位同树（D2），服务端校验） */
const canCheckSign = computed(() => auth.can('confirmation.sign'))
/** 附件下载与预览（evidence.download） */
const canDownload = computed(() => auth.can('evidence.download'))

// 办理状态标签的文字与配色都从服务端 issue-labels.ts 单一来源导入（配色原先与整改办理页各抄一份——R10 判断题①收拢）
const statusLabel = (s: string) => issueStatusLabel(s)
const categoryLabel = (c: string | null) => (c === null ? '—' : issueCategoryLabel(c))
/** 时间线动作的中文显示（与 M2（里程碑 2，计划与执行）写入的动作名对应；未识别的照原样显示）。
 *  根因侧与关闭归档六条并入服务端 issue-labels.ts 的 ROOT_CAUSE_ACTION_LABELS 单一来源
 * （R12（第 12 轮）判断题③收拢——与整改办理页根因区块同引一份），台账页自己的三条动作留在本地 */
const ACTION_LABELS: Record<string, string> = {
  registered: '正式入账', withdrawn: '受控撤销', draft_discarded: '草稿废弃',
  ...ROOT_CAUSE_ACTION_LABELS,
  ...ALERT_ACTION_LABELS, // 预警侧三条（逾期首次出现/逾期升级/整改催办）——工单 07 起挂在问题名下
  ...SMS_ACTION_LABELS, // SMS（安全管理体系）推送两条（首推/重试）——工单 08 起挂在问题名下
}
const actionLabel = (a: string) => ACTION_LABELS[a] ?? a

// ---------- 详情抽屉（工单 01；确认单区块挂在详情里） ----------

const detail = ref<IssueDetail | null>(null)
const detailOpen = ref(false)
const detailError = ref<string | null>(null)

async function openDetail(row: IssueLedgerRow) {
  detailOpen.value = true
  detail.value = null
  detailError.value = null
  try {
    detail.value = await $fetch<IssueDetail>(`/api/issues/${row.issueId}`)
  } catch (err) {
    detailError.value = errorReason(err, '问题详情加载失败')
  }
}

// ---------- 确认单区块（工单 02：编制、受控补充与风险调整、核对与签认、附件、版本历史） ----------

/** 确认单状态标签的配色（文字词表见服务端 issue-labels.ts 的 CONFIRMATION_STATUS_LABELS） */
const CONFIRMATION_STATUS_TYPE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  draft: 'info', checking: 'primary', signing: 'warning', returned: 'danger', effective: 'success',
}
/** 确认单业务事件动作的中文显示（与服务端写入的动作名对应） */
const CONFIRMATION_ACTION_LABELS: Record<string, string> = {
  created: '编制建单', content_updated: '受控补充内容', source_synced: '同步来源', risk_adjusted: '风险调整',
  submitted: '提交核对', checked_approved: '核对通过', checked_returned: '核对退回', signed: '签认生效',
  attachment_uploaded: '附件上传',
}
const confirmationActionLabel = (a: string) => CONFIRMATION_ACTION_LABELS[a] ?? a
/** 确认单事件待办状态的中文显示 */
const stateLabel = (s: string) => (s === 'pending' ? '待办中' : s === 'cancelled' ? '已取消' : '已办结')

/** 等级 → 中文显示（等级名以快照里的矩阵为准，读不到退回固定词表——照台账详情同一口径） */
const FALLBACK_LEVEL_LABELS: Record<number, string> = { 1: '一级', 2: '二级', 3: '三级', 4: '四级' }
function levelLabelOf(level: number | null, matrixSnapshot: unknown): string {
  if (level === null) return '—'
  const levels = (matrixSnapshot as { matrix?: { levels?: { level: number; name: string }[] } } | null)?.matrix?.levels
  const name = levels?.find((l) => l.level === level)?.name
  return name ?? FALLBACK_LEVEL_LABELS[level] ?? `${level} 级`
}

/** 确认单动作的忙碌态（同一时间只跑一个动作；key 用动作名） */
const confirmationBusy = ref<string | null>(null)
/** 附件上传的文件选择框 */
const attachmentInput = ref<HTMLInputElement | null>(null)
const attachmentUploading = ref(false)

/** 受控补充表单（draft/returned 可编辑；提交时只带改过的键） */
const editForm = reactive({
  fact: '' as string,
  departmentId: null as number | null,
  responsiblePersonId: null as number | null,
})
/** 风险调整表单（仅签认前——D3；severity/likelihood 空＝不动；adjusted：''＝不动、0＝清除人工调整、1—4＝设级） */
const riskForm = reactive({
  severity: null as number | null,
  likelihood: null as number | null,
  adjusted: '' as '' | 0 | 1 | 2 | 3 | 4,
  adjustmentReason: '' as string,
})
/** 责任人候选：随受控补充表单里的责任部门取该部门人员（部门还没有账号时退回审计员名册并提示）；
 *  服务端接受任意在册用户标识 */
const { options: personOptions, hint: personHint } = useUnitPeople(
  () => editForm.departmentId,
  () => ({
    id: editForm.responsiblePersonId,
    name: (detail.value?.confirmation?.content as ConfirmationContentSnapshot | undefined)?.responsibility.responsiblePersonName,
  }),
)

/** 详情（重）载后把确认单内容回填进编辑表单（只在没动手时回填——动作完成后整块刷新） */
watch(() => detail.value?.confirmation, (confirmation) => {
  if (!confirmation?.content) return
  const content = confirmation.content as ConfirmationContentSnapshot
  editForm.fact = content.fact ?? ''
  editForm.departmentId = content.responsibility.departmentId
  editForm.responsiblePersonId = content.responsibility.responsiblePersonId
  riskForm.severity = null
  riskForm.likelihood = null
  riskForm.adjusted = ''
  riskForm.adjustmentReason = ''
}, { immediate: true })

/** 确认单动作区是否有内容：有可办动作或要显示「等待核对/签认」提示时才渲染（生效后不留空框） */
const confirmationActionsShown = computed(() => {
  const c = detail.value?.confirmation
  if (!c) return false
  if (canPrepare.value && (c.can.edit || c.can.syncSource)) return true
  if (canCheckSign.value && (c.can.check || c.can.sign)) return true
  return c.status === 'checking' || c.status === 'signing'
})

/** 重载当前详情（各确认单动作成功后刷新整块） */
async function reloadDetail() {
  const issueId = detail.value?.issueId
  if (issueId === undefined) return
  detail.value = await $fetch<IssueDetail>(`/api/issues/${issueId}`)
}

/** 确认单动作的共用骨架：跑一个动作、成功提示＋重载、失败提示 */
async function runConfirmationAction(key: string, run: () => Promise<unknown>, successText: string) {
  confirmationBusy.value = key
  try {
    await run()
    ElMessage.success(successText)
    await reloadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    confirmationBusy.value = null
  }
}

const issueIdOfDetail = () => detail.value?.issueId

/** 确认单接口的地址（创建/更新/同步/风险调整分流、提交、核对、签认、附件）；
 *  统一标成普通 string：这批路径带子路由，模板串直配类型化路由表会触发超深比较（配合 $fetch<unknown> 绕开） */
const confirmationUrl = (suffix = ''): string => `/api/issues/${issueIdOfDetail()}/confirmation${suffix}`

/** 编制确认单（一问题一份；初始内容由服务端从问题现值组装） */
function prepareConfirmation() {
  if (issueIdOfDetail() === undefined) return
  void runConfirmationAction('prepare', () => $fetch<unknown>(confirmationUrl(), { method: 'POST', body: {} }), '确认单已编制（初始内容取自问题现值）')
}

/** 受控补充事实与责任（draft/returned；只提交有值的键——留空＝不动） */
function saveContent() {
  if (issueIdOfDetail() === undefined) return
  const body: Record<string, unknown> = {}
  if (editForm.fact.trim()) body.fact = editForm.fact.trim()
  if (editForm.departmentId !== null) body.departmentId = editForm.departmentId
  if (editForm.responsiblePersonId !== null) body.responsiblePersonId = editForm.responsiblePersonId
  void runConfirmationAction(
    'content',
    () => $fetch<unknown>(confirmationUrl(), { method: 'POST', body }),
    '受控补充已保存（内容版本加一，历次内容留事件快照）',
  )
}

/** 同步来源（draft/checking/returned；按问题现值重新组装——ISSUE-04「未确认内容可受控同步」） */
function syncSource() {
  if (issueIdOfDetail() === undefined) return
  void runConfirmationAction(
    'sync',
    () => $fetch<unknown>(confirmationUrl(), { method: 'POST', body: { action: 'sync' } }),
    '已按问题现值同步（内容版本加一）',
  )
}

/** 风险调整（仅签认前——D3：改严重度/可能性按当时矩阵重算，或设/清人工调整等级） */
function saveRiskAdjustment() {
  if (issueIdOfDetail() === undefined) return
  const risk: Record<string, unknown> = {}
  if (riskForm.severity !== null) risk.severity = riskForm.severity
  if (riskForm.likelihood !== null) risk.likelihood = riskForm.likelihood
  if (riskForm.adjusted !== '') {
    risk.adjustedRiskLevel = riskForm.adjusted === 0 ? null : riskForm.adjusted
    if (riskForm.adjusted !== 0) risk.adjustmentReason = riskForm.adjustmentReason.trim()
  }
  if (Object.keys(risk).length === 0) {
    ElMessage.warning('先在风险调整里选一项（严重度/可能性，或人工调整等级）')
    return
  }
  void runConfirmationAction(
    'risk',
    () => $fetch<unknown>(confirmationUrl(), { method: 'POST', body: { risk } }),
    '风险调整已保存（旧值留事件快照；新矩阵不重算历史）',
  )
}

/** 提交核对（draft/returned → checking；首次提交写流程快照） */
function submitForCheck() {
  const issueId = issueIdOfDetail()
  if (issueId === undefined) return
  void runConfirmationAction(
    'submit',
    () => $fetch<unknown>(confirmationUrl('/submit'), { method: 'POST' }),
    '已提交核对（记待办；退回后可修改重提，沿用同一单）',
  )
}

/** 核对：通过转签认 */
function checkPass() {
  const issueId = issueIdOfDetail()
  if (issueId === undefined) return
  void runConfirmationAction(
    'check',
    () => $fetch<unknown>(confirmationUrl('/check'), { method: 'POST', body: { decision: 'pass' } }),
    '核对通过，转待签认',
  )
}

/** 核对：退回（意见必填） */
async function checkReturn() {
  const issueId = issueIdOfDetail()
  if (issueId === undefined) return
  let comment: string
  try {
    const boxed = await ElMessageBox.prompt('退回必须填写核对意见（意见记业务事件，不落单据列）。', '核对退回', {
      type: 'warning', confirmButtonText: '退回', cancelButtonText: '取消',
      inputPlaceholder: '核对意见（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '核对意见必填'),
    })
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runConfirmationAction(
    'check',
    () => $fetch<unknown>(confirmationUrl('/check'), { method: 'POST', body: { decision: 'return', comment } }),
    '已退回（编制人可修改后重提，内容版本加一）',
  )
}

/** 签认生效（可选意见；同一事务写签认四列、问题转根因分析、期限留待工单 03） */
async function signEffective() {
  const issueId = issueIdOfDetail()
  if (issueId === undefined) return
  let comment = ''
  try {
    const boxed = await ElMessageBox.prompt(
      '签认后确认单内容与问题的事实/风险冻结（源问题后续变化不改写已签认内容，差异走台账标记）。签认意见可空。',
      '签认生效确认',
      {
        type: 'warning', confirmButtonText: '签认生效', cancelButtonText: '取消',
        inputPlaceholder: '签认意见（可空）',
      },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runConfirmationAction(
    'sign',
    () => $fetch<unknown>(confirmationUrl('/sign'), { method: 'POST', body: comment ? { comment } : {} }),
    '签认生效：问题转入根因分析，整改期限已按确认单生效日起算',
  )
}

/** 附件上传（编制与重提时可上传；类型白名单与 20MB（兆字节）上限同评估证据） */
function onAttachmentFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  void uploadAttachment(file)
  input.value = '' // 允许再次选择同一文件
}

async function uploadAttachment(file: File) {
  const issueId = issueIdOfDetail()
  if (issueId === undefined) return
  const fd = new FormData()
  fd.append('file', file, file.name)
  attachmentUploading.value = true
  try {
    const saved = await $fetch<{ fileName: string }>(confirmationUrl('/attachment'), { method: 'POST', body: fd })
    ElMessage.success(`附件「${(saved as { fileName: string }).fileName}」已上传（绑定当前内容版本）`)
    await reloadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, '附件上传失败，请稍后重试'))
  } finally {
    attachmentUploading.value = false
  }
}

/** 附件的受控预览与下载地址（需 evidence.download——无权限的人看到说明而非链接；服务端仍会校验） */
function attachmentUrl(fileId: number, disposition: 'inline' | 'attachment') {
  return `/api/issues/${issueIdOfDetail()}/confirmation/attachment/${fileId}?disposition=${disposition}`
}
function previewAttachment(fileId: number) {
  window.open(attachmentUrl(fileId, 'inline'), '_blank')
}

// ---------- 筛选与加载 ----------

/** 紧凑筛选条（八项；不合法值由服务端 400 拒绝并提示原因） */
const filterForm = reactive({
  departmentId: null as number | null,
  taskId: null as number | null,
  clauseNo: '' as string,
  category: null as string | null,
  riskLevel: null as number | null,
  status: null as string | null,
  discoveredRange: null as [string, string] | null,
  closedRange: null as [string, string] | null,
  keyword: '' as string,
})

const list = ref<{ total: number; items: IssueLedgerRow[] }>({ total: 0, items: [] })

/** 根因分析台账默认只看「根因阶段」：根因分析中＋观察项根因已批准待处置（后者办理状态是措施计划，
 *  原型把它放在根因分析菜单里）；选了办理状态或取消勾选就按条件看全部 */
const rootStageOnly = ref(true)
const rows = computed(() => {
  if (props.view !== 'root' || !rootStageOnly.value || filterForm.status) return list.value.items
  return list.value.items.filter((r) => r.status === 'root_analysis' || r.awaitingObservationDisposition)
})

/** 整改档案库的年度与责任单位汇总（按关闭年度；只在档案库页签展示） */
const archiveGroups = computed(() => {
  const byYear = new Map<string, Map<string, number>>()
  for (const r of list.value.items) {
    if (!r.closedOn) continue
    const year = r.closedOn.slice(0, 4)
    const depts = byYear.get(year) ?? new Map<string, number>()
    const name = r.departmentName ?? '未定单位'
    depts.set(name, (depts.get(name) ?? 0) + 1)
    byYear.set(year, depts)
  }
  return [...byYear.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([year, depts]) => ({
    year,
    total: [...depts.values()].reduce((x, y) => x + y, 0),
    departments: [...depts.entries()].map(([name, count]) => ({ name, count })),
  }))
})
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterForm.departmentId !== null) params.departmentId = String(filterForm.departmentId)
    if (filterForm.taskId !== null) params.taskId = String(filterForm.taskId)
    if (filterForm.clauseNo.trim()) params.clauseNo = filterForm.clauseNo.trim()
    if (filterForm.category) params.category = filterForm.category
    if (filterForm.riskLevel !== null) params.riskLevel = String(filterForm.riskLevel)
    if (filterForm.status) params.status = filterForm.status
    if (filterForm.keyword.trim()) params.keyword = filterForm.keyword.trim()
    // 页签预置条件：审批页只看待审批的根因；档案库只看已关闭（ARCH-02）
    if (props.view === 'root-approval') params.rootApprovalStatus = 'submitted'
    if (props.view === 'archive') params.status = 'closed'
    if (filterForm.discoveredRange) {
      params.discoveredFrom = filterForm.discoveredRange[0]
      params.discoveredTo = filterForm.discoveredRange[1]
    }
    if (filterForm.closedRange) {
      params.closedFrom = filterForm.closedRange[0]
      params.closedTo = filterForm.closedRange[1]
    }
    list.value = await $fetch<typeof list.value>('/api/issues', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '台账加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

function resetFilter() {
  filterForm.departmentId = null
  filterForm.taskId = null
  filterForm.clauseNo = ''
  filterForm.category = null
  filterForm.riskLevel = null
  filterForm.status = null
  filterForm.discoveredRange = null
  filterForm.closedRange = null
  filterForm.keyword = ''
  void loadIssues()
}

watch(() => ({ ...filterForm }), () => { void loadIssues() })
// 深链初始化（M4（里程碑 4，报告）工单 03 R09（第 9 轮）缺失①补落——CR-07 的「跳转整改记录」落点）：
// 支持 ?clauseNo=（条款编号——来源快照检索）与 ?taskId=（任务标识）两个查询参数，进入页面即带上筛选取数
const route = useRoute()
onMounted(() => {
  // 其他页签（确认单列表、风险等级评估等）带 issueId 跳来时直接打开该问题详情
  const qIssue = typeof route.query.issueId === 'string' && /^\d+$/.test(route.query.issueId) ? Number(route.query.issueId) : null
  if (qIssue !== null) void openDetail({ issueId: qIssue } as IssueLedgerRow)
  const qClause = typeof route.query.clauseNo === 'string' ? route.query.clauseNo.trim() : ''
  if (qClause) filterForm.clauseNo = qClause
  const qTask = typeof route.query.taskId === 'string' && /^\d+$/.test(route.query.taskId) ? Number(route.query.taskId) : null
  if (qTask !== null) filterForm.taskId = qTask
  void loadIssues()
})

// ---------- 筛选候选（单位与任务） ----------

const unitOptions = ref<{ id: number; label: string }[]>([])
const taskOptions = ref<{ id: number; label: string }[]>([])

onMounted(async () => {
  try {
    const [orgs, tracking] = await Promise.all([
      $fetch<{ items: OrgNode[] }>('/api/roster/organizations'),
      $fetch<TrackingView>('/api/plans/tracking'),
    ])
    unitOptions.value = flattenOrgs(orgs.items).map((n) => ({ id: n.id, label: `${n.name}（${n.code}）` }))
    taskOptions.value = tracking.tasks.map((t) => ({ id: t.taskId, label: `${t.taskCode} ${t.entryName}` }))
  } catch {
    // 候选加载失败不阻塞台账主数据（筛选框仍可留空看全量）
  }
})

// ---------- 受控撤销（D6：仅「确认单不存在或未生效」的已入账问题） ----------

const withdrawingId = ref<number | null>(null)

async function withdraw(row: IssueLedgerRow) {
  if (!canManage.value) return
  let reason: string
  try {
    const boxed = await ElMessageBox.prompt(
      `确定撤销问题「${row.number}」吗？撤销原因必填；撤销后问题保留在台账（标「已撤销」），不再进入确认与整改。`,
      '受控撤销确认',
      {
        type: 'warning', confirmButtonText: '撤销', cancelButtonText: '取消',
        inputPlaceholder: '撤销原因（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '撤销原因必填'),
      },
    )
    reason = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  withdrawingId.value = row.issueId
  try {
    await $fetch(`/api/issues/${row.issueId}/withdraw`, { method: 'POST', body: { reason } })
    ElMessage.success(`问题 ${row.number} 已撤销（台账保留「已撤销」记录）`)
    await loadIssues()
    if (detail.value?.issueId === row.issueId) detail.value = await $fetch<IssueDetail>(`/api/issues/${row.issueId}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '撤销失败'))
  } finally {
    withdrawingId.value = null
  }
}

// ---------- SMS（安全管理体系）推送区块（工单 08：推送/重试按钮按 ledger.manage 显示——D8 手动逐问题，
// 不自动推送、不做批量推送；集成行状态与请求/响应快照展示。服务端校验不依赖按钮显隐——前提不满足给可读拒绝） ----------

/** 推送/重试的忙碌态（同一时间只跑一个动作） */
const smsBusy = ref(false)

/** 推送（首推）与重试共用骨架：跑动作、成功提示＋重载详情（区块随详情刷新）、失败提示可读原因 */
async function runSmsAction(kind: 'push' | 'retry') {
  const issueId = detail.value?.issueId
  if (issueId === undefined || smsBusy.value) return
  smsBusy.value = true
  const url: string = `/api/issues/${issueId}/${kind === 'push' ? 'sms-push' : 'sms-retry'}`
  try {
    await $fetch<{ record: SmsRecordView }>(url, { method: 'POST', body: {} })
    ElMessage.success(kind === 'push' ? '已推送 SMS（安全管理体系），回执见集成行状态' : '已重试推送 SMS（安全管理体系），回执见集成行状态')
    await reloadDetail()
  } catch (err) {
    ElMessage.error(errorReason(err, kind === 'push' ? '推送失败' : '重试失败'))
  } finally {
    smsBusy.value = false
  }
}
</script>

<template>
  <div class="ledger-page">
    <h2>{{ meta.title }}</h2>
    <el-alert type="info" :closable="false" class="head-note" :title="meta.note" />

    <!-- 整改档案库：按年度与责任单位汇总（ARCH-02） -->
    <div v-if="isArchive && archiveGroups.length" class="archive-summary">
      <div v-for="g in archiveGroups" :key="g.year" class="archive-card">
        <div class="archive-year">{{ g.year }} 年度档案 <b>{{ g.total }}</b> 条</div>
        <div class="muted">
          <span v-for="(d, i) in g.departments" :key="d.name">{{ i ? '、' : '' }}{{ d.name }} {{ d.count }}</span>
        </div>
      </div>
    </div>

    <!-- 紧凑筛选条（八项） -->
    <div class="filter-bar">
      <el-select v-model="filterForm.departmentId" filterable clearable placeholder="责任单位" style="width: 180px">
        <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
      </el-select>
      <el-select v-model="filterForm.taskId" filterable clearable placeholder="任务" style="width: 200px">
        <el-option v-for="t in taskOptions" :key="t.id" :value="t.id" :label="t.label" />
      </el-select>
      <el-input v-model="filterForm.clauseNo" placeholder="条款编号（来源快照检索）" clearable style="width: 190px" />
      <el-select v-model="filterForm.category" clearable placeholder="类别" style="width: 110px">
        <el-option v-for="(label, code) in ISSUE_CATEGORY_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-select v-model="filterForm.riskLevel" clearable placeholder="风险等级" style="width: 110px">
        <el-option v-for="n in [1, 2, 3, 4]" :key="n" :value="n" :label="['一级', '二级', '三级', '四级'][n - 1]" />
      </el-select>
      <el-input v-model="filterForm.keyword" placeholder="关键词（编号或事实）" clearable style="width: 190px" />
      <el-select v-if="!isArchive" v-model="filterForm.status" clearable placeholder="办理状态" style="width: 120px">
        <el-option v-for="(label, code) in ISSUE_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-date-picker v-model="filterForm.discoveredRange" type="daterange" value-format="YYYY-MM-DD"
        range-separator="~" start-placeholder="发现日期起" end-placeholder="发现日期止" style="width: 230px" />
      <el-date-picker v-model="filterForm.closedRange" type="daterange" value-format="YYYY-MM-DD"
        range-separator="~" start-placeholder="关闭日期起" end-placeholder="关闭日期止" style="width: 230px" />
      <el-button link @click="resetFilter">重置</el-button>
      <el-checkbox v-if="view === 'root'" v-model="rootStageOnly" :disabled="!!filterForm.status">只看根因阶段（含待观察项处置）</el-checkbox>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${rows.length} 条` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <el-table :data="rows" border size="small" empty-text="没有符合条件的问题（检查单提交后正式入账的问题会出现在这里）">
      <el-table-column label="编号" width="175">
        <template #default="{ row }">
          <span class="issue-code">{{ (row as IssueLedgerRow).number }}</span>
        </template>
      </el-table-column>
      <el-table-column label="事实摘要" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).fact ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类别" width="110">
        <template #default="{ row }">
          <span>{{ categoryLabel((row as IssueLedgerRow).category) }}</span>
          <span v-if="(row as IssueLedgerRow).categoryUpgraded" class="muted">
            （原{{ categoryLabel((row as IssueLedgerRow).originalCategory) }}）
          </span>
        </template>
      </el-table-column>
      <el-table-column label="风险" width="120">
        <template #default="{ row }">
          <template v-if="(row as IssueLedgerRow).riskLevelLabel">
            <span>{{ (row as IssueLedgerRow).riskLevelLabel }}</span>
            <span class="muted">{{ (row as IssueLedgerRow).adjustedRiskLevel !== null ? '（调整）' : '（自动）' }}</span>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="责任部门" width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column v-if="!isArchive" label="当前期限" width="100">
        <template #default="{ row }">{{ (row as IssueLedgerRow).dueOn ?? '—' }}</template>
      </el-table-column>
      <el-table-column v-if="isArchive" label="关闭 / 保存至" width="120">
        <template #default="{ row }">
          <div>{{ (row as IssueLedgerRow).closedOn ?? '—' }}</div>
          <div class="muted">≥ {{ (row as IssueLedgerRow).retainUntil ?? '—' }}</div>
        </template>
      </el-table-column>
      <el-table-column v-if="showRootColumn" label="根因审批" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="rootApprovalStatusType((row as IssueLedgerRow).rootApprovalStatus)">{{ (row as IssueLedgerRow).rootApprovalStatusLabel }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="办理状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="issueStatusType((row as IssueLedgerRow).status)">{{ statusLabel((row as IssueLedgerRow).status) }}</el-tag>
          <el-tag v-if="(row as IssueLedgerRow).awaitingObservationDisposition" size="small" type="warning" class="sub-tag">待观察项处置</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="来源" width="130">
        <template #default="{ row }">
          <el-tag v-if="(row as IssueLedgerRow).divergence" size="small" type="danger">源评估已变化</el-tag>
          <span v-else class="muted">{{ (row as IssueLedgerRow).sourceClauseNo ?? '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="showRootColumn ? 150 : 130" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openDetail(row as IssueLedgerRow)">{{ view === 'trace' ? '全流程追溯' : view === 'archive' ? '查看卷宗' : '详情' }}</el-button>
          <el-button v-if="showRootColumn" link type="primary" size="small"
            @click="navigateTo(`/issues/rectify?issueId=${(row as IssueLedgerRow).issueId}`)">办理根因</el-button>
          <el-button v-if="canManage && (row as IssueLedgerRow).canWithdraw" link type="danger" size="small"
            :loading="withdrawingId === (row as IssueLedgerRow).issueId"
            @click="withdraw(row as IssueLedgerRow)">撤销</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 详情抽屉 -->
    <el-drawer v-model="detailOpen" size="640px" :title="detail ? `问题 ${detail.number}` : '问题详情'">
      <el-alert v-if="detailError" type="error" :closable="false" :title="detailError" />
      <div v-if="detail" class="detail">
        <div class="detail-head">
          <el-tag :type="detail.ledgerStatus === 'withdrawn' ? 'info' : 'success'">{{ detail.ledgerStatusLabel }}</el-tag>
          <el-tag :type="issueStatusType(detail.status)">{{ statusLabel(detail.status) }}</el-tag>
          <el-tag v-if="detail.divergence" type="danger">源评估已变化</el-tag>
          <span class="muted">入账 {{ fmtTime(detail.registeredAt) }} · 发现日 {{ detail.discoveredOn }}</span>
        </div>
        <el-alert v-if="detail.divergence" type="warning" :closable="false" class="block"
          :title="`源评估已变化：入账时结论「${detail.divergence.registeredConclusionLabel}」，当前评估结论「${detail.divergence.currentConclusionLabel}」`"
          description="未签认的问题可受控撤销；已签认或已进入整改的只保持并展示两边结论（COMMON-05 从严）。" />

        <div class="block">
          <h4>事实</h4>
          <p class="fact-text">{{ detail.fact ?? '—' }}</p>
          <p class="muted">发现人：{{ detail.discoveredBy.name ?? detail.discoveredBy.id }} · 类别：{{ categoryLabel(detail.category) }}<template v-if="detail.categoryUpgraded">（原{{ categoryLabel(detail.originalCategory) }}，升级留痕）</template></p>
        </div>

        <div class="block">
          <h4>风险（三值与矩阵快照）</h4>
          <p>
            严重度 {{ detail.risk.severity ?? '—' }} × 可能性 {{ detail.risk.likelihood ?? '—' }} ＝ 乘积 {{ detail.risk.riskValue ?? '—' }}；
            自动等级 <b>{{ detail.risk.automaticRiskLevelLabel ?? '—' }}</b>
            <template v-if="detail.risk.adjustedRiskLevel !== null">；人工调整等级 <b>{{ detail.risk.adjustedRiskLevelLabel }}</b></template>
            ；当前等级 <b>{{ detail.risk.currentLevelLabel ?? '—' }}</b>
          </p>
          <p class="muted">矩阵快照随入账定格（新矩阵不重算历史）；签认前的风险调整入口在下方确认单区块。</p>
        </div>

        <div class="block">
          <h4>责任</h4>
          <p>责任部门：{{ detail.responsibility.departmentName ?? '—' }} · 责任人：{{ detail.responsibility.responsiblePersonName ?? '—' }}</p>
          <p class="muted">当前期限：{{ detail.deadline.dueOn ?? '—（确认单生效后由期限计算写入）' }}</p>
        </div>

        <div v-if="detail.source" class="block">
          <h4>来源与追溯</h4>
          <p>
            条款/检查项：{{ detail.source.displayNo ?? '—' }}（键 {{ detail.source.itemKey ?? '—' }}，{{ detail.source.sourceType === 'standard' ? '标准项' : detail.source.sourceType === 'internal' ? '内部项' : detail.source.sourceType ?? '—' }}）
          </p>
          <p>
            检查单：{{ detail.source.checklistCode ?? '—' }} 第 {{ detail.source.checklistVersionRevisionNo ?? '—' }} 版 ·
            任务：<NuxtLink v-if="detail.source.taskId" :to="`/plans/tracking`" class="link">{{ detail.source.taskCode ?? detail.source.taskId }}</NuxtLink>
            <span v-else>—</span>
          </p>
          <p>
            执行实例：{{ detail.source.executionId ?? '—' }}
            <NuxtLink v-if="detail.source.executionId" :to="`/execution/assessment?id=${detail.source.executionId}`" class="link">打开评估页</NuxtLink>
            · 评估行：{{ detail.source.assessmentId }}（实际评估日 {{ detail.source.assessedOn ?? '—' }}）
          </p>
        </div>

        <!-- 确认单区块（工单 02 点亮） -->
        <div class="block">
          <h4>现场问题确认单</h4>
          <template v-if="detail.confirmation">
            <div class="detail-head">
              <el-tag :type="CONFIRMATION_STATUS_TYPE[detail.confirmation.status] ?? 'info'">{{ detail.confirmation.statusLabel }}</el-tag>
              <span class="issue-code">{{ detail.confirmation.number }}</span>
              <span class="muted">内容版本 v{{ detail.confirmation.contentRevision }} · 编制 {{ detail.confirmation.preparedBy.name ?? detail.confirmation.preparedBy.id }}（{{ fmtTime(detail.confirmation.preparedAt) }}）</span>
            </div>

            <!-- 内容（服务端从问题现值组装；历次内容在下方版本历史） -->
            <template v-if="detail.confirmation.content">
              <p class="fact-text">事实：{{ detail.confirmation.content.fact ?? '—' }}</p>
              <p class="muted">
                依据（来源快照引用）：{{ detail.confirmation.content.basis.displayNo ?? '—' }}（键 {{ detail.confirmation.content.basis.itemKey ?? '—' }} ·
                检查单 {{ detail.confirmation.content.basis.checklistCode ?? '—' }} · 任务 {{ detail.confirmation.content.basis.taskCode ?? '—' }}）
              </p>
              <p>
                类别：{{ categoryLabel(detail.confirmation.content.category) }}；
                风险：严重度 {{ detail.confirmation.content.risk.severity ?? '—' }} × 可能性 {{ detail.confirmation.content.risk.likelihood ?? '—' }} ＝ {{ detail.confirmation.content.risk.riskValue ?? '—' }}
                （自动 {{ levelLabelOf(detail.confirmation.content.risk.automaticRiskLevel, detail.confirmation.content.risk.matrixSnapshot) }}
                <template v-if="detail.confirmation.content.risk.adjustedRiskLevel !== null">，人工调整 {{ levelLabelOf(detail.confirmation.content.risk.adjustedRiskLevel, detail.confirmation.content.risk.matrixSnapshot) }}</template>）
              </p>
              <p class="muted">
                责任部门：{{ detail.confirmation.content.responsibility.departmentName ?? '—' }} ·
                责任人：{{ detail.confirmation.content.responsibility.responsiblePersonName ?? '—' }}
              </p>
            </template>

            <!-- 编制侧：受控补充（draft/returned；类别与来源性质不可改——RULE-05、RISK-04） -->
            <div v-if="canPrepare && detail.confirmation.can.edit" class="subform">
              <p class="form-title">受控补充事实与责任（内容版本加一；历次内容留事件快照）</p>
              <el-input v-model="editForm.fact" type="textarea" :rows="2" placeholder="事实（留空＝本次不动）" />
              <div class="form-row">
                <el-select v-model="editForm.departmentId" filterable clearable placeholder="责任部门（留空＝不动）" style="width: 200px">
                  <el-option v-for="u in unitOptions" :key="u.id" :value="u.id" :label="u.label" />
                </el-select>
                <el-select v-model="editForm.responsiblePersonId" filterable clearable placeholder="责任人（留空＝不动）" style="width: 180px">
                  <el-option v-for="p in personOptions" :key="p.id" :value="p.id" :label="p.label" />
                </el-select>
                <el-button size="small" type="primary" :loading="confirmationBusy === 'content'" @click="saveContent">保存补充</el-button>
              </div>
              <p v-if="personHint" class="muted">{{ personHint }}</p>
            </div>

            <!-- 编制侧：风险调整（仅签认前——D3） -->
            <div v-if="canPrepare && detail.confirmation.can.adjustRisk" class="subform">
              <!-- 类别与来源性质不可改的口径＝RULE-05、RISK-04（旧内部条目号只在代码注释，不上界面） -->
              <p class="form-title">风险调整（仅签认前；类别与来源性质不可改）</p>
              <div class="form-row">
                <span class="muted">严重度</span>
                <el-input-number v-model="riskForm.severity" :min="1" :max="5" size="small" style="width: 110px" placeholder="不动" />
                <span class="muted">可能性</span>
                <el-input-number v-model="riskForm.likelihood" :min="1" :max="5" size="small" style="width: 110px" placeholder="不动" />
                <span class="muted">人工调整等级</span>
                <el-select v-model="riskForm.adjusted" size="small" style="width: 150px" placeholder="不动">
                  <el-option label="不动" value="" />
                  <el-option label="清除人工调整" :value="0" />
                  <el-option v-for="n in [1, 2, 3, 4]" :key="n" :label="['一级', '二级', '三级', '四级'][n - 1]" :value="n" />
                </el-select>
              </div>
              <div class="form-row">
                <el-input v-model="riskForm.adjustmentReason" size="small" style="width: 320px" placeholder="人工调整理由（设人工调整等级时必填）" />
                <el-button size="small" type="primary" :loading="confirmationBusy === 'risk'" @click="saveRiskAdjustment">保存风险调整</el-button>
              </div>
              <p class="muted">改严重度/可能性会按当时矩阵重算乘积与自动等级并更新矩阵快照（旧值留事件快照）；设人工调整等级须同写理由/人员/时间。</p>
            </div>

            <!-- 附件（义务⑦⑩：编制与重提时可上传；下载需 evidence.download） -->
            <div class="subform">
              <p class="form-title">依据附件（绑定内容版本）</p>
              <el-table v-if="detail.confirmation.attachments.length" :data="detail.confirmation.attachments" border size="small">
                <el-table-column label="文件名" min-width="160" show-overflow-tooltip>
                  <template #default="{ row }">{{ (row as ConfirmationView['attachments'][number]).fileName }}</template>
                </el-table-column>
                <el-table-column label="类型" width="120">
                  <template #default="{ row }">{{ (row as ConfirmationView['attachments'][number]).mediaTypeLabel }}</template>
                </el-table-column>
                <el-table-column label="版本" width="60">
                  <template #default="{ row }">v{{ (row as ConfirmationView['attachments'][number]).contentRevision }}</template>
                </el-table-column>
                <el-table-column label="操作" width="130">
                  <template #default="{ row }">
                    <template v-if="canDownload">
                      <el-button link type="primary" size="small" @click="previewAttachment((row as ConfirmationView['attachments'][number]).fileId)">预览</el-button>
                      <a class="link" :href="attachmentUrl((row as ConfirmationView['attachments'][number]).fileId, 'attachment')" download>下载</a>
                    </template>
                    <span v-else class="muted">需下载权限</span>
                  </template>
                </el-table-column>
              </el-table>
              <p v-else class="muted">还没有依据附件。</p>
              <div v-if="canPrepare && detail.confirmation.can.edit" class="form-row">
                <input ref="attachmentInput" type="file" class="file-input" @change="onAttachmentFile">
                <el-button size="small" type="primary" :loading="attachmentUploading" @click="attachmentInput?.click()">上传附件</el-button>
                <span class="muted">图片与文档，单文件不超过 20MB（兆字节）；下载与预览记操作日志。</span>
              </div>
            </div>

            <!-- 动作区（按权限码与状态显隐；签认的同树校验（D2）在服务端） -->
            <div v-if="confirmationActionsShown" class="actions subform">
              <el-button v-if="canPrepare && detail.confirmation.can.edit" size="small" type="primary"
                :loading="confirmationBusy === 'submit'" @click="submitForCheck">提交核对</el-button>
              <el-button v-if="canPrepare && detail.confirmation.can.syncSource" size="small"
                :loading="confirmationBusy === 'sync'" @click="syncSource">同步来源</el-button>
              <el-button v-if="canCheckSign && detail.confirmation.can.check" size="small" type="success"
                :loading="confirmationBusy === 'check'" @click="checkPass">核对通过</el-button>
              <el-button v-if="canCheckSign && detail.confirmation.can.check" size="small" type="danger"
                :loading="confirmationBusy === 'check'" @click="checkReturn">核对退回</el-button>
              <el-button v-if="canCheckSign && detail.confirmation.can.sign" size="small" type="warning"
                :loading="confirmationBusy === 'sign'" @click="signEffective">签认生效</el-button>
              <p v-if="detail.confirmation.status === 'checking' && !canCheckSign" class="muted">等待责任单位接口人核对（须持签认权限且与责任单位同树）。</p>
              <p v-if="detail.confirmation.status === 'signing' && !canCheckSign" class="muted">等待责任单位领导签认（须持签认权限且与责任单位同树）。</p>
            </div>

            <!-- 签认事实（生效后展示：签认人、时间与所签内容版本——CONFIRM-03） -->
            <div v-if="detail.confirmation.status === 'effective'" class="subform">
              <p>
                签认人：{{ detail.confirmation.signedBy?.name ?? detail.confirmation.signedBy?.id ?? '—' }} ·
                签认时间：{{ fmtTime(detail.confirmation.signedAt) }} · 生效时间：{{ fmtTime(detail.confirmation.effectiveAt) }}
              </p>
              <p class="muted">
                签认绑定内容版本 v{{ ((detail.confirmation.signerSnapshot as { signedContentRevision?: number } | null)?.signedContentRevision ?? detail.confirmation.contentRevision) }}；
                生效后确认单内容与问题的事实/风险冻结（源问题后续变化走台账差异标记）。
              </p>
            </div>

            <!-- 版本历史与办理轨迹（业务事件） -->
            <div class="subform">
              <p class="form-title">内容版本与办理轨迹（业务事件）</p>
              <el-timeline v-if="detail.confirmation.events.length">
                <el-timeline-item v-for="e in detail.confirmation.events" :key="e.id" :timestamp="fmtTime(e.occurredAt)"
                  :type="e.state === 'pending' ? 'primary' : e.state === 'cancelled' ? 'info' : undefined">
                  <b>{{ confirmationActionLabel(e.action) }}</b><template v-if="e.contentRevision !== null"> · v{{ e.contentRevision }}</template> · {{ e.actorName || '—' }}
                  <el-tag v-if="e.state !== 'completed'" size="small" :type="e.state === 'pending' ? 'warning' : 'info'">{{ stateLabel(e.state) }}</el-tag>
                  <span v-if="e.comment" class="muted">（{{ e.comment }}）</span>
                </el-timeline-item>
              </el-timeline>
              <p v-else class="muted">还没有业务事件。</p>
            </div>
          </template>
          <template v-else-if="canPrepare && detail.ledgerStatus === 'registered' && detail.status === 'awaiting_confirmation'">
            <el-button type="primary" size="small" :loading="confirmationBusy === 'prepare'" @click="prepareConfirmation">编制确认单</el-button>
            <!-- 一问题一份的口径＝domain-001 第 3 条（旧内部条目号只在代码注释，不上界面——M3（里程碑 3，整改闭环）里程碑末清理换业务语） -->
            <span class="muted">一问题一份（不重复建单）；初始内容由服务端从问题现值组装，CF（现场问题确认单）编号创建时分配。</span>
          </template>
          <p v-else class="muted">
            还没有确认单<template v-if="detail.status !== 'awaiting_confirmation'">（问题已离开待确认阶段）</template>。
          </p>
        </div>

        <!-- 根因分析区块（工单 04 点亮：只读摘要——审批状态、分析概要、条目、提交/审批事实与观察项处置事实；
             办理入口在整改办理页） -->
        <div class="block">
          <h4>根因分析</h4>
          <template v-if="detail.rootCauseAnalysis">
            <div class="detail-head">
              <el-tag size="small" :type="rootApprovalStatusType(detail.rootCauseAnalysis.rootApprovalStatus)">
                整体审批：{{ detail.rootCauseAnalysis.rootApprovalStatusLabel }}
              </el-tag>
              <span v-if="detail.rootCauseAnalysis.submittedAt" class="muted">
                提交 {{ fmtTime(detail.rootCauseAnalysis.submittedAt) }}（{{ detail.rootCauseAnalysis.submittedBy?.name ?? detail.rootCauseAnalysis.submittedBy?.id ?? '—' }}）
              </span>
              <span v-if="detail.rootCauseAnalysis.approvedAt" class="muted">
                批准 {{ fmtTime(detail.rootCauseAnalysis.approvedAt) }}（{{ detail.rootCauseAnalysis.approvedBy?.name ?? detail.rootCauseAnalysis.approvedBy?.id ?? '—' }}）
              </span>
            </div>
            <template v-if="detail.rootCauseAnalysis.analysis">
              <p>
                分析方法：<b>{{ rootCauseMethodLabel(detail.rootCauseAnalysis.analysis.method) }}</b> ·
                分析人员：{{ detail.rootCauseAnalysis.analysis.analyst || '—' }}
                <template v-if="detail.rootCauseAnalysis.analysis.evidenceNote">
                  · 证据依据说明：{{ detail.rootCauseAnalysis.analysis.evidenceNote }}
                </template>
              </p>
              <p class="fact-text">{{ detail.rootCauseAnalysis.analysis.process || '—' }}</p>
            </template>
            <p v-else class="muted">还没有根因分析内容（确认单生效后由整改责任人在整改办理页填报）。</p>
            <el-table v-if="detail.rootCauseAnalysis.causes.length" :data="detail.rootCauseAnalysis.causes" border size="small" class="history-table">
              <el-table-column label="#" width="46">
                <template #default="{ $index }">{{ $index + 1 }}</template>
              </el-table-column>
              <el-table-column label="根因描述" min-width="200">
                <template #default="{ row }">{{ (row as RootCauseSummary['causes'][number]).description }}</template>
              </el-table-column>
              <el-table-column label="依据" min-width="140">
                <template #default="{ row }">{{ (row as RootCauseSummary['causes'][number]).basis ?? '—' }}</template>
              </el-table-column>
            </el-table>
            <p v-if="detail.rootCauseAnalysis.approvalComment && detail.rootCauseAnalysis.rootApprovalStatus !== 'approved'" class="muted">最近退回意见：{{ detail.rootCauseAnalysis.approvalComment }}</p>
            <p v-if="detail.rootCauseAnalysis.disposition" class="muted">
              观察项处置：{{ detail.rootCauseAnalysis.disposition.dispositionLabel }} ·
              理由：{{ detail.rootCauseAnalysis.disposition.reason }} ·
              决定人：{{ detail.rootCauseAnalysis.disposition.by?.name ?? detail.rootCauseAnalysis.disposition.by?.id ?? '—' }}
              · 时间：{{ detail.rootCauseAnalysis.disposition.at ?? '—' }}（决定记录后不提供反改——重开属后续受控流程，当前不提供）
            </p>
          </template>
          <p v-else class="muted">还没进入根因分析阶段（确认单生效后点亮）。</p>
        </div>

        <!-- 整改验证区块（工单 06 点亮：只读摘要——验证单事实、默认验证人＝原发现审计员、历次记录与材料件数；
             办理入口在整改验证页） -->
        <div class="block">
          <h4>整改验证</h4>
          <template v-if="detail.verification">
            <div class="detail-head">
              <el-tag size="small" :type="verificationStatusType(detail.verification.status)">
                验证单：{{ verificationStatusLabel(detail.verification.status) }}
              </el-tag>
              <span class="issue-code">{{ detail.verification.number }}</span>
              <span class="muted">
                默认验证人（原发现审计员）：{{ detail.verification.defaultVerifierName ?? '—' }}
              </span>
            </div>
            <el-table v-if="detail.verification.records.length" :data="detail.verification.records" border size="small" class="history-table">
              <el-table-column label="次" width="46">
                <template #default="{ row }">{{ (row as VerificationSummary['records'][number]).attemptNo }}</template>
              </el-table-column>
              <el-table-column label="提交" width="165">
                <template #default="{ row }">
                  {{ fmtTime((row as VerificationSummary['records'][number]).submittedAt) }}
                  （{{ (row as VerificationSummary['records'][number]).submittedByName ?? '—' }}）
                </template>
              </el-table-column>
              <el-table-column label="方式" width="90">
                <template #default="{ row }">{{ (row as VerificationSummary['records'][number]).methodLabel }}</template>
              </el-table-column>
              <el-table-column label="结论" width="80">
                <template #default="{ row }">{{ (row as VerificationSummary['records'][number]).conclusionLabel }}</template>
              </el-table-column>
              <el-table-column label="办理" width="165">
                <template #default="{ row }">
                  {{ fmtTime((row as VerificationSummary['records'][number]).verifiedAt) }}
                  {{ (row as VerificationSummary['records'][number]).verifiedByName ? `（${(row as VerificationSummary['records'][number]).verifiedByName}）` : '' }}
                </template>
              </el-table-column>
              <el-table-column label="意见" min-width="160" show-overflow-tooltip>
                <template #default="{ row }">{{ (row as VerificationSummary['records'][number]).comment ?? '—' }}</template>
              </el-table-column>
            </el-table>
            <p v-else class="muted">还没有验证记录（提交材料后生成第 1 条）。</p>
            <p class="muted">
              验证材料 {{ detail.verification.materialCount }} 件；历次结论与意见只读保留（不能清空失败历史——失败退回后重新整改再提追加记录）。
            </p>
          </template>
          <p v-else class="muted">
            还没有整改验证单（确认单生效、措施全部完成后由整改责任人在整改办理页提交验证材料生成）。
          </p>
        </div>

        <!-- 措施与执行区块（工单 05 点亮：只读摘要——按根因分组的措施清单、类型/执行状态/执行说明/完成时刻/
             证据件数；办理入口在整改办理页） -->
        <div class="block">
          <h4>措施与执行</h4>
          <template v-if="detail.actions.length">
            <div v-for="group in detail.actions" :key="group.rootCauseId" class="subform">
              <p class="form-title">根因 {{ group.sortOrder }}：{{ group.description }}</p>
              <el-table v-if="group.actions.length" :data="group.actions" border size="small" class="history-table">
                <el-table-column label="类型" width="90">
                  <template #default="{ row }">{{ (row as ActionSummaryGroup['actions'][number]).actionTypeLabel }}</template>
                </el-table-column>
                <el-table-column label="措施描述" min-width="170" show-overflow-tooltip>
                  <template #default="{ row }">{{ (row as ActionSummaryGroup['actions'][number]).description }}</template>
                </el-table-column>
                <el-table-column label="执行状态" width="80">
                  <template #default="{ row }">{{ (row as ActionSummaryGroup['actions'][number]).executionStatusLabel }}</template>
                </el-table-column>
                <el-table-column label="执行说明" min-width="140" show-overflow-tooltip>
                  <template #default="{ row }">{{ (row as ActionSummaryGroup['actions'][number]).executionNote ?? '—（未填写）' }}</template>
                </el-table-column>
                <el-table-column label="完成时刻" width="165">
                  <template #default="{ row }">{{ fmtTime((row as ActionSummaryGroup['actions'][number]).completedAt) }}</template>
                </el-table-column>
                <el-table-column label="证据" width="58">
                  <template #default="{ row }">{{ (row as ActionSummaryGroup['actions'][number]).evidenceCount }} 件</template>
                </el-table-column>
              </el-table>
              <p v-else class="muted">这条根因下还没有措施。</p>
            </div>
          </template>
          <p v-else class="muted">还没有措施（根因批准后由整改责任人在整改办理页制定并执行）。</p>
        </div>

        <!-- SMS（安全管理体系）推送区块（工单 08 点亮：集成行状态与请求/响应快照展示——外部编号、重试次数、
             最近尝试时间；推送/重试按钮按 ledger.manage 显示（D8 手动逐问题，不自动、不批量）；
             本系统主控——外部回执不改写问题任何字段，只落集成行与业务事件） -->
        <div class="block">
          <h4>SMS（安全管理体系）推送</h4>
          <template v-if="detail.smsIntegration">
            <div class="detail-head">
              <el-tag size="small" :type="smsIntegrationStatusType(detail.smsIntegration.status)">
                {{ smsIntegrationStatusLabel(detail.smsIntegration.status) }}
              </el-tag>
              <span class="muted">推送方式：{{ detail.smsIntegration.modeLabel }}</span>
              <span class="muted">外部编号：{{ detail.smsIntegration.externalId ?? '—' }}</span>
              <span class="muted">重试次数：{{ detail.smsIntegration.retryCount }}</span>
              <span class="muted">最近尝试：{{ fmtTime(detail.smsIntegration.attemptedAt) }}</span>
            </div>
            <p v-if="detail.smsIntegration.requestSnapshot" class="muted">
              请求快照：办理状态 {{ detail.smsIntegration.requestSnapshot.issue.statusLabel }}；
              来源标识 任务 {{ detail.smsIntegration.requestSnapshot.source.taskCode ?? '—' }} ·
              检查单 {{ detail.smsIntegration.requestSnapshot.source.checklistCode ?? '—' }} ·
              条款 {{ detail.smsIntegration.requestSnapshot.source.displayNo ?? '—' }}；
              附件关联 {{ detail.smsIntegration.requestSnapshot.attachments.total }} 件
             （确认单依据 {{ detail.smsIntegration.requestSnapshot.attachments.confirmationAttachments }}、
              措施证据 {{ detail.smsIntegration.requestSnapshot.attachments.actionEvidence }}、
              验证材料 {{ detail.smsIntegration.requestSnapshot.attachments.verificationMaterials }}）。
            </p>
            <p v-if="detail.smsIntegration.responseSnapshot" class="muted">
              响应快照：{{ detail.smsIntegration.responseSnapshot.accepted ? '模拟接收端点已受理' : '模拟接收端点未受理' }}<template v-if="!detail.smsIntegration.responseSnapshot.accepted && detail.smsIntegration.responseSnapshot.reason">——{{ detail.smsIntegration.responseSnapshot.reason }}</template>。
            </p>
          </template>
          <p v-else class="muted">还没有推送记录（确认单生效后可手动推送给安全管理体系，回执为演示模拟）。</p>
          <div v-if="canManage && (!detail.smsIntegration || detail.smsIntegration.status === 'failure')" class="actions">
            <el-button v-if="!detail.smsIntegration" type="primary" size="small" :loading="smsBusy" @click="runSmsAction('push')">
              推送 SMS（安全管理体系）
            </el-button>
            <el-button v-else type="warning" size="small" :loading="smsBusy" @click="runSmsAction('retry')">
              重试推送
            </el-button>
            <span class="muted">
              {{ !detail.smsIntegration
                ? '手动逐问题推送（不自动、不批量）；确认单签认生效后才能推送，失败可重试。'
                : '失败后可重试（沿用同一集成行与同一幂等键，重试次数递增）；成功后不再提供重试。' }}
            </span>
          </div>
        </div>

        <div v-if="detail.withdrawal" class="block">
          <h4>撤销事实</h4>
          <p>撤销人：{{ detail.withdrawal.byName ?? '—' }} · 撤销时间：{{ detail.withdrawal.at ?? '—' }}</p>
          <p>原因：{{ detail.withdrawal.reason ?? '—' }}</p>
        </div>

        <div class="block">
          <h4>办理时间线（业务事件）</h4>
          <el-timeline v-if="detail.timeline.length">
            <el-timeline-item v-for="e in detail.timeline" :key="e.id" :timestamp="fmtTime(e.occurredAt)">
              <b>{{ actionLabel(e.action) }}</b> · {{ e.actorName || '—' }}
              <span v-if="e.comment" class="muted">（{{ e.comment }}）</span>
              <p v-if="e.action === 'withdrawn' && e.snapshot && typeof e.snapshot === 'object' && 'reason' in (e.snapshot as Record<string, unknown>)" class="muted">
                原因：{{ String((e.snapshot as Record<string, unknown>).reason) }}
              </p>
            </el-timeline-item>
          </el-timeline>
          <p v-else class="muted">还没有业务事件</p>
        </div>

        <div v-if="canManage && detail.canWithdraw" class="block actions">
          <el-button type="danger" :loading="withdrawingId === detail.issueId" @click="withdraw({ issueId: detail.issueId, number: detail.number } as IssueLedgerRow)">
            受控撤销
          </el-button>
          <span class="muted">仅「确认单不存在或未生效」的已入账问题可撤销（原因必填；撤销后保留台账记录）。</span>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.ledger-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.sub-tag { margin-top: 2px; }
.archive-summary { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.archive-card { border: 1px solid var(--el-border-color); border-radius: 6px; padding: 8px 12px; background: var(--el-fill-color-lighter); }
.archive-year { margin-bottom: 4px; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; flex: none; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.issue-code { font-family: Consolas, Menlo, monospace; }
.detail { display: flex; flex-direction: column; gap: 4px; }
.detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.block { margin-top: 10px; }
.block h4 { margin: 0 0 6px; font-size: 14px; }
.block p { margin: 0 0 4px; font-size: 13px; line-height: 1.7; }
.fact-text { white-space: pre-wrap; }
.link { color: var(--el-color-primary); text-decoration: none; }
.actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.subform { margin-top: 8px; padding: 8px; border: 1px solid #e4e7ed; border-radius: 4px; }
.subform p { margin: 0 0 6px; font-size: 13px; line-height: 1.7; }
.form-title { font-weight: 600; }
.form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.file-input { display: none; }
.history-table { margin-top: 8px; }
.placeholder-row { margin-top: 6px; }
</style>
