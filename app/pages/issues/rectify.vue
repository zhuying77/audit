<script setup lang="ts">
// 整改办理页（M3（里程碑 3，整改闭环）工单 03；工单 04 起根因区块点亮；工单 05 起措施与执行区块点亮；
// 工单 06 起「提交验证材料」区块点亮——前提预检、提交动作、验证单状态与另附材料）：
// 问题列表＋期限区块（当前期限、初始期限、计算依据快照——对照快照里的工作日清单核对届满日）＋延期
// 申请/审批动作与延期历史＋根因分析区块（方法指引与文本字段——5Why（五问法）/鱼骨图/自由分析，不做画板、
// 条目列表、提交/审批/退回）＋观察项处置入口（三路径对话框，理由必填——D4 决定人持 ledger.manage）＋
// 措施与执行区块（按根因分组列措施、创建/编辑、执行流转、证据上传下载、提交验证前提校验的缺项提示——
// 演示剧本第 6 步「缺证据时被拒、缺项逐条定位」落点；展示问题的当前期限——措施无独立期限）＋
// 提交验证材料区块（前提缺项逐条报出、首提/再提、另附材料——验证办理在整改验证页）。
// 只读对全体登录用户开放（4.1 节管理层/查询人员行）；根因填报与提交、措施制定与执行、验证材料提交按
// rectify.execute、整体审批按 rectify.approve（D1）、观察项处置按 ledger.manage、证据下载按 evidence.download
// 显示（服务端校验不依赖按钮显隐——双闸口径）。根因与处置口径的唯一全列处是规格「根因分析与观察项处置
//（工单 04）」节：批准后分析内容与条目锁定（domain-002 第 4 条）、观察项三路径——no_action（不整改关闭）
// /voluntary_action（自愿整改）/upgrade（升级为发现项）。措施口径的唯一全列处是规格「措施与执行（工单 05）」节：
// 只能挂在已批准的根因下、planned（待执行）→in_progress（执行中）→completed（已完成）不可跳级、
// 首条执行中联动问题转整改中、全部完成后方可提交验证材料。验证口径的唯一全列处是规格
// 「整改验证与关闭（工单 06）」节：同一验证单同时只有一条待验证记录、失败退回后重新整改再提追加记录。
import type { IssueLedgerRow } from '~~/server/utils/issue-ledger-service'
import type { DeadlineBasisSnapshot, DeadlineView } from '~~/server/utils/deadline-service'
import type { ExtensionIssueView, ExtensionView } from '~~/server/utils/extension-service'
import type { RootCauseView } from '~~/server/utils/root-cause-service'
import type { ActionIssueView, ActionRowView, VerifyReadiness } from '~~/server/utils/action-service'
import type { VerificationIssueView } from '~~/server/utils/verification-service'
import {
  issueCategoryLabel, issueStatusLabel, issueStatusType, ISSUE_CATEGORY_LABELS, ISSUE_STATUS_LABELS,
  OBSERVATION_DISPOSITION_LABELS, rootApprovalStatusLabel, rootApprovalStatusType,
  rootCauseActionLabel, rootCauseMethodLabel, ACTION_TYPE_LABELS, actionEventLabel,
  actionExecutionStatusType, actionTypeType, verificationStatusLabel, verificationStatusType,
} from '~~/server/utils/issue-labels'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'
import { formatBytes } from '~/utils/format'
import { useAuthStore } from '~/stores/auth'

/** 库里的时间是零时区串，界面一律按中国时区显示（china-time.ts 同一口径）；空值显示「—」 */
const fmtTime = (value: string | null | undefined) => (value ? formatChinaTime(value) : '—')

useHead({ title: '整改办理' })

const auth = useAuthStore()
/** 延期申请、根因填报、措施制定与执行（rectify.execute——整改责任人） */
const canExecute = computed(() => auth.can('rectify.execute'))
/** 延期审批（rectify.approve——单位领导，D1：被审计单位授权签认人员） */
const canApprove = computed(() => auth.can('rectify.approve'))
/** 观察项处置（ledger.manage——质量审计管理人员，D4） */
const canDispose = computed(() => auth.can('ledger.manage'))
/** 证据下载与预览（evidence.download——记操作日志） */
const canDownload = computed(() => auth.can('evidence.download'))

// 办理状态标签的文字与配色都从服务端 issue-labels.ts 单一来源导入（配色原先与台账页各抄一份——R10 判断题①收拢）
const statusLabel = (s: string) => issueStatusLabel(s)
const categoryLabel = (c: string | null) => (c === null ? '—' : issueCategoryLabel(c))

// ---------- 列表与筛选（沿台账页的紧凑筛选条；这里收窄到办理相关的几项） ----------

const filterForm = reactive({
  status: null as string | null,
  category: null as string | null,
})
const list = ref<{ total: number; items: IssueLedgerRow[] }>({ total: 0, items: [] })
const loading = ref(false)
const loadError = ref<string | null>(null)

async function loadIssues() {
  loading.value = true
  try {
    const params: Record<string, string> = {}
    if (filterForm.status) params.status = filterForm.status
    if (filterForm.category) params.category = filterForm.category
    list.value = await $fetch<typeof list.value>('/api/issues', { query: params })
    loadError.value = null
  } catch (err) {
    loadError.value = errorReason(err, '问题清单加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

watch(() => ({ ...filterForm }), () => { void loadIssues() })
onMounted(() => {
  void loadIssues()
  // 从其他页签（根因分析台账/审批、预警等）带 issueId 跳来时直接打开该问题的办理面板
  const q = useRoute().query.issueId
  if (typeof q === 'string' && /^\d+$/.test(q)) void openPanel({ issueId: Number(q) } as IssueLedgerRow)
})

// ---------- 办理抽屉：期限区块＋延期区块＋根因区块（工单 04 点亮）＋措施占位 ----------

const detailOpen = ref(false)
const deadline = ref<DeadlineView | null>(null)
const extensions = ref<ExtensionIssueView | null>(null)
const rootCause = ref<RootCauseView | null>(null)
const panelError = ref<string | null>(null)
const panelLoading = ref(false)

/** 延期申请表单（只能后延——服务端与 ck_extension_forward 双重把关） */
const extensionForm = reactive({
  requestedDueOn: null as string | null,
  reason: '' as string,
})
/** 延期动作的忙碌态 */
const extensionBusy = ref<string | null>(null)

const issueIdOfPanel = () => extensions.value?.issueId

/** 抽屉五块数据的共用装载（期限、延期、根因、措施、验证——根因视图同时是观察项处置入口的状态来源，
 *  措施视图随带前提校验结果与动作口径，验证视图随带提交/另附材料与验证单状态口径） */
async function fetchPanel(issueId: number) {
  const [deadlineView, extensionView, rootView, actionView, verificationView] = await Promise.all([
    $fetch<DeadlineView>(`/api/issues/${issueId}/deadline`),
    $fetch<ExtensionIssueView>(`/api/issues/${issueId}/extensions`),
    $fetch<RootCauseView>(`/api/issues/${issueId}/root-analysis`),
    $fetch<ActionIssueView>(`/api/issues/${issueId}/actions`),
    $fetch<VerificationIssueView>(`/api/issues/${issueId}/verification`),
  ])
  deadline.value = deadlineView
  extensions.value = extensionView
  rootCause.value = rootView
  syncRootForm(rootView)
  actions.value = actionView
  readiness.value = actionView.readiness
  syncActionForm(actionView)
  verification.value = verificationView
}

async function openPanel(row: IssueLedgerRow) {
  detailOpen.value = true
  deadline.value = null
  extensions.value = null
  rootCause.value = null
  actions.value = null
  readiness.value = null
  verification.value = null
  panelError.value = null
  extensionForm.requestedDueOn = null
  extensionForm.reason = ''
  panelLoading.value = true
  try {
    await fetchPanel(row.issueId)
  } catch (err) {
    panelError.value = errorReason(err, '办理信息加载失败')
  } finally {
    panelLoading.value = false
  }
}

/** 重载抽屉数据（各动作成功后刷新整块） */
async function reloadPanel() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  await fetchPanel(issueId)
}

/** 延期动作的共用骨架：跑一个动作、成功提示＋重载、失败提示 */
async function runExtensionAction(key: string, run: () => Promise<unknown>, successText: string) {
  extensionBusy.value = key
  try {
    await run()
    ElMessage.success(successText)
    extensionForm.requestedDueOn = null
    extensionForm.reason = ''
    await reloadPanel()
    await loadIssues() // 列表的「当前期限」列随批准变化
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    extensionBusy.value = null
  }
}

/** 申请延期（整改责任人；旧值取当前期限、只能后延、理由必填、同一时刻仅一项待审批） */
function submitExtensionRequest() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (!extensionForm.requestedDueOn || !extensionForm.reason.trim()) {
    ElMessage.warning('先填申请延至的日期与延期理由（日期须晚于当前期限）')
    return
  }
  void runExtensionAction(
    'request',
    () => $fetch<unknown>(`/api/issues/${issueId}/extensions`, {
      method: 'POST',
      body: { requestedDueOn: extensionForm.requestedDueOn, reason: extensionForm.reason.trim() },
    }),
    '延期申请已提交（待单位领导审批；批准前当前期限不变）',
  )
}

/** 批准延期（单位领导；核对旧值未漂移——漂移会被拒并提示重新申请） */
async function approveExtension(pending: ExtensionView) {
  let comment = ''
  try {
    const boxed = await ElMessageBox.prompt(
      `批准后当前期限将从 ${pending.oldDueOn} 改为 ${pending.requestedDueOn}（旧值与新值都留在延期历史里）。
批准意见可空。`, '批准延期确认',
      { type: 'warning', confirmButtonText: '批准', cancelButtonText: '取消', inputPlaceholder: '批准意见（可空）' },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runExtensionAction(
    'approve',
    () => $fetch<unknown>(`/api/extensions/${pending.extensionId}/approve`, { method: 'POST', body: comment ? { comment } : {} }),
    '已批准延期（当前期限更新、初始期限不动、旧值留延期历史）',
  )
}

/** 驳回延期（单位领导；意见必填） */
async function rejectExtension(pending: ExtensionView) {
  let comment: string
  try {
    const boxed = await ElMessageBox.prompt('驳回意见必填（记延期单与业务事件；不改当前期限）。', '驳回延期',
      { type: 'warning', confirmButtonText: '驳回', cancelButtonText: '取消', inputPlaceholder: '驳回意见（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '驳回意见必填') },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runExtensionAction(
    'reject',
    () => $fetch<unknown>(`/api/extensions/${pending.extensionId}/reject`, { method: 'POST', body: { comment } }),
    '已驳回延期（不改当前期限；整改责任人可按当前期限重新申请）',
  )
}

// ---------- 根因区块（工单 04）：方法指引与文本字段、条目列表、提交/审批/退回；观察项处置入口 ----------

/** 根因分析方法指引（RCA-01：辅助方式与指引——人工判断为准，不做画板） */
const METHOD_GUIDES: Record<string, string> = {
  five_why: '指引：沿「为什么」逐层追问（通常五层），从现象追到可纠正的系统性原因。',
  fishbone: '指引：按人、机、料、法、环等维度分类列举候选原因，再逐项核证取舍。',
  free: '指引：按实际情况叙述分析过程与结论（方法仅辅助，人工判断为准）。',
}
// 根因侧动作标签收在服务端 issue-labels.ts 的 ROOT_CAUSE_ACTION_LABELS／rootCauseActionLabel 单一来源
//（R12（第 12 轮）判断题③收拢——本页事件轨迹与台账页办理时间线同引一份，词表外照原样显示——不猜）

/** 分析填报表单（条目按清单顺序保存——排序由服务端落 sortOrder，这里提供上移/下移） */
const analysisForm = reactive({
  method: 'five_why' as string,
  process: '',
  analyst: '',
  evidenceNote: '',
  causes: [] as { id: number | null; description: string; basis: string }[],
})
/** 根因动作的忙碌态 */
const rootBusy = ref<string | null>(null)
/** 观察项处置对话框（三路径；理由必填——no_action（不整改关闭）为不整改理由、upgrade（升级为发现项）为升级理由） */
const disposeForm = reactive({
  open: false,
  decision: 'no_action' as keyof typeof OBSERVATION_DISPOSITION_LABELS,
  reason: '',
})

/** 服务端视图回填表单（保存/提交/审批动作成功重载后，以库里最新内容为准） */
function syncRootForm(view: RootCauseView) {
  analysisForm.method = view.analysis?.method ?? 'five_why'
  analysisForm.process = view.analysis?.process ?? ''
  analysisForm.analyst = view.analysis?.analyst ?? ''
  analysisForm.evidenceNote = view.analysis?.evidenceNote ?? ''
  analysisForm.causes = view.causes.map((c) => ({ id: c.id, description: c.description, basis: c.basis ?? '' }))
}

function addCause() {
  analysisForm.causes.push({ id: null, description: '', basis: '' })
}
function removeCause(index: number) {
  analysisForm.causes.splice(index, 1)
}
function moveCause(index: number, dir: -1 | 1) {
  const target = index + dir
  if (target < 0 || target >= analysisForm.causes.length) return
  const [row] = analysisForm.causes.splice(index, 1)
  analysisForm.causes.splice(target, 0, row!)
}

/** 根因动作的共用骨架：跑一个动作、成功提示＋重载整块、失败提示 */
async function runRootAction(key: string, run: () => Promise<unknown>, successText: string) {
  rootBusy.value = key
  try {
    await run()
    ElMessage.success(successText)
    await reloadPanel()
    await loadIssues() // 列表的办理状态列随审批/处置变化
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    rootBusy.value = null
  }
}

/** 保存根因分析（rectify.execute；仅 root_analysis（根因分析）阶段且 draft（草稿）/returned（已退回）——
 *  submitted（待审批）与 approved（已批准）服务端拒改——批准后锁定） */
function saveRootAnalysis() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (!analysisForm.process.trim() || !analysisForm.analyst.trim()) {
    ElMessage.warning('分析过程与分析人员必填（方法与指引仅辅助，人工判断为准）')
    return
  }
  if (analysisForm.causes.some((c) => !c.description.trim())) {
    ElMessage.warning('每条根因条目的描述必填（一个问题可有多条根因；没有条目可先留空草稿）')
    return
  }
  void runRootAction(
    'save',
    () => $fetch<unknown>(`/api/issues/${issueId}/root-analysis`, {
      method: 'PUT',
      body: {
        method: analysisForm.method,
        process: analysisForm.process.trim(),
        analyst: analysisForm.analyst.trim(),
        evidenceNote: analysisForm.evidenceNote.trim(),
        causes: analysisForm.causes.map((c) => ({ ...(c.id !== null ? { id: c.id } : {}), description: c.description.trim(), basis: c.basis.trim() })),
      },
    }),
    '根因分析已保存（旧内容留业务事件快照）',
  )
}

/** 提交根因审批（rectify.execute；draft（草稿）/returned（已退回）可提交——退回补充后重提沿用同一内容） */
function submitRootAnalysis() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (!analysisForm.process.trim() || !analysisForm.analyst.trim() || analysisForm.causes.length === 0) {
    ElMessage.warning('先保存分析内容并至少录入一条根因条目，再提交审批（送审后至办结前不可编辑）')
    return
  }
  void runRootAction(
    'submit',
    () => $fetch<unknown>(`/api/issues/${issueId}/root-analysis/submit`, { method: 'POST' }),
    '已提交根因审批（待单位领导通过或退回；提交后至办结前分析内容与条目锁定）',
  )
}

/** 通过根因审批（rectify.approve——D1 单位领导；批准后锁定，问题转措施计划阶段） */
async function approveRootAnalysis() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  let comment = ''
  try {
    const boxed = await ElMessageBox.prompt(
      '通过后根因分析内容与条目锁定（批准后不得增删改），问题转入措施计划阶段。审批意见可空。', '通过根因审批确认',
      { type: 'warning', confirmButtonText: '通过', cancelButtonText: '取消', inputPlaceholder: '审批意见（可空）' },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runRootAction(
    'approve',
    () => $fetch<unknown>(`/api/issues/${issueId}/root-analysis/approve`, { method: 'POST', body: comment ? { comment } : {} }),
    '根因审批已通过（批准后锁定；问题转措施计划阶段）',
  )
}

/** 退回根因（rectify.approve；意见必填——退回后整改责任人可补充重提） */
async function returnRootAnalysis() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  let comment: string
  try {
    const boxed = await ElMessageBox.prompt('退回意见必填（落审批意见列并留业务事件；整改责任人可补充后重提）。', '退回根因',
      { type: 'warning', confirmButtonText: '退回', cancelButtonText: '取消', inputPlaceholder: '退回意见（必填）', inputValidator: (v: string) => (v && v.trim() ? true : '退回意见必填') },
    )
    comment = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runRootAction(
    'return',
    () => $fetch<unknown>(`/api/issues/${issueId}/root-analysis/return`, { method: 'POST', body: { comment } }),
    '已退回根因（整改责任人可补充后重提；历次提交与意见留业务事件）',
  )
}

/** 打开观察项处置对话框（三路径；入口仅 root_analysis 已批准的观察项显示——决定人须 ledger.manage（D4）） */
function openDisposeDialog() {
  disposeForm.open = true
  disposeForm.decision = 'no_action'
  disposeForm.reason = ''
}

/** 提交观察项处置（ledger.manage——D4；no_action（不整改关闭）同一事务关闭归档；决定记录后不提供反改） */
function confirmDispose() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (!disposeForm.reason.trim()) {
    ElMessage.warning('处置理由必填（不整改关闭填不整改理由、升级为发现项填升级理由）')
    return
  }
  const decision = disposeForm.decision
  void runRootAction(
    'dispose',
    async () => {
      await $fetch<unknown>(`/api/issues/${issueId}/observation-disposition`, {
        method: 'POST',
        body: { decision, reason: disposeForm.reason.trim() },
      })
      disposeForm.open = false
    },
    decision === 'no_action'
      ? '已处置：不整改关闭（同一事务关闭归档——保留期＝归档日加三个日历年，到期不自动删除）'
      : decision === 'upgrade'
        ? '已处置：升级为发现项（编号与问题身份不变、升级理由留痕；升级后走完整闭环）'
        : '已处置：自愿整改（决定已记录；转入措施执行——与发现项同流程）',
  )
}

// ---------- 措施与执行区块（工单 05）：创建/编辑、执行流转、证据上传下载、前提校验缺项提示 ----------

/** 措施视图（GET /api/issues/[id]/actions——按根因分组、随带前提校验结果与动作口径） */
const actions = ref<ActionIssueView | null>(null)
/** 措施动作的忙碌态（key 带措施标识区分各行按钮） */
const actionBusy = ref<string | null>(null)
/** 前提校验的展示位（初始随视图带回，预检按钮经 GET /api/issues/[id]/verify-readiness 现算刷新） */
const readiness = ref<VerifyReadiness | null>(null)

/** 制定表单（挂在已批准的根因下；类型限纠正/预防——词表 ACTION_TYPE_LABELS 单一来源） */
const actionForm = reactive({
  rootCauseId: null as number | null,
  actionType: 'corrective' as string,
  description: '',
})

/** 服务端视图回填制定表单（装载/重载后选中有效的根因——当前选择不在根因清单时回落到第一条） */
function syncActionForm(view: ActionIssueView) {
  if (view.groups.length === 0) {
    actionForm.rootCauseId = null
    return
  }
  if (actionForm.rootCauseId === null || !view.groups.some((g) => g.rootCauseId === actionForm.rootCauseId)) {
    actionForm.rootCauseId = view.groups[0]!.rootCauseId
  }
}

/** 证据上传共用一个隐藏文件输入（当前目标措施存 evidenceActionId——照台账页确认单附件的写法） */
const evidenceInput = ref<HTMLInputElement | null>(null)
let evidenceActionId = 0

/** 措施动作的共用骨架：跑一个动作、成功提示＋重载整块、失败提示 */
async function runActionAction(key: string, run: () => Promise<unknown>, successText: string): Promise<void> {
  actionBusy.value = key
  try {
    await run()
    ElMessage.success(successText)
    await reloadPanel()
    await loadIssues() // 列表的办理状态列随首条执行中的联动变化
  } catch (err) {
    ElMessage.error(errorReason(err, '操作失败，请稍后重试'))
  } finally {
    actionBusy.value = null
  }
}

/** 制定措施（rectify.execute＋视图 can 双闸；只能挂在已批准的根因下——服务层校验） */
function submitCreateAction() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (actionForm.rootCauseId === null || !actionForm.description.trim()) {
    ElMessage.warning('先选根因并填写措施描述（类型限纠正/预防）')
    return
  }
  void runActionAction(
    'create',
    () => $fetch<unknown>(`/api/issues/${issueId}/actions`, {
      method: 'POST',
      body: { rootCauseId: actionForm.rootCauseId, actionType: actionForm.actionType, description: actionForm.description.trim() },
    }),
    '措施已制定（执行状态从待执行起步；每次流转记业务事件）',
  ).then(() => { actionForm.description = '' })
}

/** 转执行中（rectify.execute；首条转执行中的措施把问题切到整改中——服务层联动） */
function startAction(row: ActionRowView) {
  void runActionAction(
    `transition-${row.id}`,
    () => $fetch<unknown>(`/api/actions/${row.id}/transition`, { method: 'POST', body: { to: 'in_progress' } }),
    '措施已转执行中（首条执行中的措施会把问题切到整改中）',
  )
}

/** 转完成（rectify.execute；顺带记执行说明——可空，提交验证材料前每条都须有） */
async function completeAction(row: ActionRowView) {
  let note = ''
  try {
    const boxed = await ElMessageBox.prompt(
      '完成时顺带记录执行说明（可空——之后也可单独维护；提交验证材料前每条措施都须有执行说明与证据）。', '转完成确认',
      { type: 'warning', confirmButtonText: '完成', cancelButtonText: '取消', inputType: 'textarea', inputPlaceholder: '执行说明（可空）' },
    )
    note = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runActionAction(
    `transition-${row.id}`,
    () => $fetch<unknown>(`/api/actions/${row.id}/transition`, { method: 'POST', body: note ? { to: 'completed', executionNote: note } : { to: 'completed' } }),
    '措施已完成（完成时刻已按实际完成事实记录）',
  )
}

/** 维护执行说明（rectify.execute；执行说明随执行维护——提交验证材料的前提之一） */
async function editActionNote(row: ActionRowView) {
  let note: string
  try {
    const boxed = await ElMessageBox.prompt('执行说明随执行维护（提交验证材料前每条措施都须有执行说明）。', '执行说明',
      { confirmButtonText: '保存', cancelButtonText: '取消', inputType: 'textarea', inputValue: row.executionNote ?? '', inputPlaceholder: '执行说明' },
    )
    note = String(boxed.value ?? '').trim()
  } catch {
    return
  }
  void runActionAction(
    `note-${row.id}`,
    () => $fetch<unknown>(`/api/actions/${row.id}`, { method: 'PUT', body: { executionNote: note } }),
    '执行说明已保存',
  )
}

/** 选证据文件（措施名下上传——问题关闭前可传） */
function pickEvidence(row: ActionRowView) {
  evidenceActionId = row.id
  evidenceInput.value?.click()
}

/** 上传执行证据（multipart 字段名 file；类型白名单与 20MB（兆字节）上限沿评估证据同一份） */
async function onEvidenceFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const form = new FormData()
  form.append('file', file)
  await runActionAction(
    `evidence-${evidenceActionId}`,
    () => $fetch<unknown>(`/api/actions/${evidenceActionId}/evidence`, { method: 'POST', body: form }),
    '执行证据已上传（下载与预览记操作日志）',
  )
}

/** 证据下载/预览的地址（预览用 inline——浏览器原生预览） */
function evidenceUrl(actionId: number, fileId: number, disposition: 'attachment' | 'inline' = 'attachment'): string {
  return `/api/actions/${actionId}/evidence/${fileId}?disposition=${disposition}`
}

/** 预检提交验证条件（rectify.execute——GET verify-readiness 现算；缺项逐条定位） */
async function precheckReadiness() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  actionBusy.value = 'precheck'
  try {
    readiness.value = await $fetch<VerifyReadiness>(`/api/issues/${issueId}/verify-readiness`)
  } catch (err) {
    ElMessage.error(errorReason(err, '预检失败，请稍后重试'))
  } finally {
    actionBusy.value = null
  }
}

// ---------- 提交验证材料区块（工单 06）：提交动作、另附材料、验证单状态与材料展示 ----------

/** 验证视图（GET /api/issues/[id]/verification——验证单事实、历次记录、材料与动作口径） */
const verification = ref<VerificationIssueView | null>(null)
/** 另附验证材料共用一个隐藏文件输入（照措施证据上传的写法） */
const materialInput = ref<HTMLInputElement | null>(null)

/** 提交验证材料（rectify.execute＋服务端 can 双闸；前提缺项服务端逐条报出——有预检结果时先按它提前拦） */
function submitVerificationMaterials() {
  const issueId = issueIdOfPanel()
  if (issueId === undefined) return
  if (readiness.value && !readiness.value.ready) {
    ElMessage.warning(`还有 ${readiness.value.missing.length} 项缺件，补齐后才能提交验证材料（见下方缺项清单）`)
    return
  }
  void runActionAction(
    'submit-materials',
    () => $fetch<unknown>(`/api/issues/${issueId}/verification/materials`, { method: 'POST' }),
    '验证材料已提交（验证单与第 1 条验证记录已生成，问题转待验证——验证办理在整改验证页）',
  )
}

/** 另附验证材料（rectify.execute＋服务端 can 双闸；验证单已存在且问题未关闭可传） */
function pickMaterial() {
  materialInput.value?.click()
}

/** 上传另附验证材料（multipart 字段名 file；类型白名单与 20MB（兆字节）上限沿评估证据同一份） */
async function onMaterialFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const verificationId = verification.value?.verification?.id
  if (verificationId === undefined) return
  const form = new FormData()
  form.append('file', file)
  await runActionAction(
    'material-upload',
    () => $fetch<unknown>(`/api/verifications/${verificationId}/materials`, { method: 'POST', body: form }),
    '验证材料已上传（下载与预览记操作日志）',
  )
}

/** 验证材料下载/预览的地址（预览用 inline——浏览器原生预览；下载与预览记操作日志） */
function materialUrl(fileId: number, disposition: 'attachment' | 'inline' = 'attachment'): string {
  const verificationId = verification.value?.verification?.id ?? 0
  return `/api/verifications/${verificationId}/materials/${fileId}?disposition=${disposition}`
}

// ---------- 期限区块的展示辅助 ----------

/** 已延期过（当前期限晚于初始期限——延期批准的痕迹；初始期限不改写） */
const extended = computed(() => {
  const d = deadline.value
  return d !== null && d.dueOn !== null && d.originalDueOn !== null && d.dueOn !== d.originalDueOn
})

/** 申请入口的可用口径：期限已算（确认单已生效）、未关闭、无待审批项（权限另按 rectify.execute 显示） */
const canRequest = computed(() => {
  const e = extensions.value
  return e !== null && e.dueOn !== null && e.status !== 'closed' && e.status !== 'withdrawn' && e.pending === null
})
</script>

<template>
  <div class="rectify-page">
    <!-- 工作台/通知中心直达进入时的回程条（无 returnUrl 参数时不渲染——M4（里程碑 4，报告）工单 07，PORTAL-04） -->
    <PortalReturnBar />
    <h2>整改办理</h2>
    <el-alert type="info" :closable="false" class="head-note"
      title="期限在确认单生效的同一事务按工作日历计算（初始期限此后不改写；日历或规则变化不静默重算历史）。延期由整改责任人申请、单位领导逐次审批：批准前当前期限不变，批准后旧值与新值都留在延期历史（延期不删除历史逾期事实）。根因分析在确认生效后填报、单位领导整体审批（批准后锁定）；观察项在根因批准后由质量审计管理人员三选一处置（不整改关闭／自愿整改／升级为发现项）。措施在已批准的根因下制定并执行（责任部门与完成日期继承问题，状态逐级流转不可跳级），全部措施完成后方可提交验证材料。" />

    <!-- 紧凑筛选条（办理相关的两项） -->
    <div class="filter-bar">
      <el-select v-model="filterForm.status" clearable placeholder="办理状态" style="width: 130px">
        <el-option v-for="(label, code) in ISSUE_STATUS_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <el-select v-model="filterForm.category" clearable placeholder="类别" style="width: 110px">
        <el-option v-for="(label, code) in ISSUE_CATEGORY_LABELS" :key="code" :value="code" :label="label" />
      </el-select>
      <span class="muted push">{{ loading ? '正在加载…' : `共 ${list.total} 条` }}</span>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />

    <el-table :data="list.items" border size="small" empty-text="没有符合条件的问题（检查单提交后正式入账的问题会出现在这里）">
      <el-table-column label="编号" width="175">
        <template #default="{ row }">
          <span class="issue-code">{{ (row as IssueLedgerRow).number }}</span>
        </template>
      </el-table-column>
      <el-table-column label="事实摘要" min-width="220" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).fact ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="类别" width="90">
        <template #default="{ row }">{{ categoryLabel((row as IssueLedgerRow).category) }}</template>
      </el-table-column>
      <el-table-column label="责任部门" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ (row as IssueLedgerRow).departmentName ?? '—' }}</template>
      </el-table-column>
      <el-table-column label="当前期限" width="105">
        <template #default="{ row }">{{ (row as IssueLedgerRow).dueOn ?? '—（未生效）' }}</template>
      </el-table-column>
      <el-table-column label="办理状态" width="100">
        <template #default="{ row }">
          <el-tag size="small" :type="issueStatusType((row as IssueLedgerRow).status)">{{ statusLabel((row as IssueLedgerRow).status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="90" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" size="small" @click="openPanel(row as IssueLedgerRow)">办理</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 办理抽屉：期限区块＋延期区块＋占位 -->
    <el-drawer v-model="detailOpen" size="640px" :title="deadline ? `问题 ${deadline.number}` : '整改办理'">
      <el-alert v-if="panelError" type="error" :closable="false" :title="panelError" />
      <div v-if="deadline && extensions" class="detail">
        <div class="detail-head">
          <el-tag :type="issueStatusType(deadline.status)">{{ statusLabel(deadline.status) }}</el-tag>
          <el-tag v-if="extended" type="warning">已延期</el-tag>
          <span class="issue-code">{{ deadline.number }}</span>
        </div>

        <!-- 期限区块：当前期限、初始期限与计算依据快照（对照工作日清单核对届满日） -->
        <div class="block">
          <h4>期限</h4>
          <p>
            当前期限：<b>{{ deadline.dueOn ?? '—（确认单未生效，期限未计算）' }}</b>
            <template v-if="extended">（已延期）</template>；
            初始期限：<b>{{ deadline.originalDueOn ?? '—' }}</b>（确认生效时首次计算，此后不改写）
          </p>
          <template v-if="deadline.basisSnapshot">
            <p class="muted">
              生效日 {{ deadline.basisSnapshot.effectiveOn }} · 起算日 {{ deadline.basisSnapshot.startOn }}（生效次一工作日起算，
              {{ deadline.basisSnapshot.startRule }}） · {{ deadline.basisSnapshot.defaultWorkdays }} 个工作日届满
            </p>
            <p class="muted">
              日历配置：标识 {{ deadline.basisSnapshot.calendar.settingId }}（修订 {{ deadline.basisSnapshot.calendar.revisionNo }}），
              覆盖 {{ deadline.basisSnapshot.calendar.year }} 年，周末 {{ deadline.basisSnapshot.calendar.weekendDays.join('、') }}
            </p>
            <p class="workdays-title">实际采用的工作日清单（末位即届满日——对照核对）：</p>
            <div class="workdays">
              <span v-for="(day, index) in deadline.basisSnapshot.workdays" :key="day" class="workday"
                :class="{ due: index === deadline.basisSnapshot!.workdays.length - 1 }">
                {{ day }}<template v-if="index === deadline.basisSnapshot!.workdays.length - 1">（届满）</template>
              </span>
            </div>
            <p v-if="deadline.basisSnapshot.beyondCalendarNote" class="muted">{{ deadline.basisSnapshot.beyondCalendarNote }}</p>
            <p class="muted">计算依据快照随落值定格：日历或期限规则此后变化不静默重算历史（既有期限保留当时规则和结果）。</p>
          </template>
        </div>

        <!-- 延期区块：申请（整改责任人）、待审批（单位领导批准/驳回）、延期历史 -->
        <div class="block">
          <h4>延期</h4>

          <!-- 申请（rectify.execute；旧值取当前期限、只能后延、理由必填、同一时刻仅一项待审批） -->
          <div v-if="canExecute && canRequest" class="subform">
            <p class="form-title">申请延期（当前期限 {{ extensions.dueOn }}；批准前不变）</p>
            <div class="form-row">
              <el-date-picker v-model="extensionForm.requestedDueOn" type="date" value-format="YYYY-MM-DD"
                placeholder="申请延至（须晚于当前期限）" style="width: 200px" />
              <el-button size="small" type="primary" :loading="extensionBusy === 'request'" @click="submitExtensionRequest">提交申请</el-button>
            </div>
            <el-input v-model="extensionForm.reason" type="textarea" :rows="2" placeholder="延期理由（必填）" class="reason-input" />
          </div>
          <p v-else-if="extensions.dueOn === null" class="muted">确认单未生效、期限未计算，还不能申请延期。</p>
          <p v-else-if="extensions.pending === null && extensions.status === 'closed'" class="muted">问题已关闭，延期不再可办理。</p>

          <!-- 待审批项（rectify.approve——单位领导逐次审批；批准前不改当前期限） -->
          <template v-if="extensions.pending">
            <div class="subform pending-box">
              <p class="form-title">待审批的延期申请</p>
              <p>
                {{ extensions.pending.requestedBy.name ?? extensions.pending.requestedBy.id }} 申请：{{ extensions.pending.oldDueOn }} →
                <b>{{ extensions.pending.requestedDueOn }}</b>（{{ fmtTime(extensions.pending.requestedAt) }}）
              </p>
              <p>理由：{{ extensions.pending.reason }}</p>
              <div v-if="canApprove" class="form-row">
                <el-button size="small" type="success" :loading="extensionBusy === 'approve'"
                  @click="approveExtension(extensions.pending)">批准</el-button>
                <el-button size="small" type="danger" :loading="extensionBusy === 'reject'"
                  @click="rejectExtension(extensions.pending)">驳回（意见必填）</el-button>
                <span class="muted">批准时核对旧值未漂移；批准后 updated_revision（修订号）递增。</span>
              </div>
              <p v-else class="muted">等待单位领导审批（须持延期审批权限）。</p>
            </div>
          </template>

          <!-- 延期历史（旧值/新值/理由/审批意见；延期不删除历史逾期事实；延期单不编号——以申请行为准） -->
          <el-table v-if="extensions.items.length" :data="extensions.items" border size="small" class="history-table">
            <el-table-column label="申请时间" width="165">
              <template #default="{ row }">{{ fmtTime((row as ExtensionView).requestedAt) }}</template>
            </el-table-column>
            <el-table-column label="申请人" width="90">
              <template #default="{ row }">{{ (row as ExtensionView).requestedBy.name ?? (row as ExtensionView).requestedBy.id }}</template>
            </el-table-column>
            <el-table-column label="旧期限 → 新期限" width="180">
              <template #default="{ row }">{{ (row as ExtensionView).oldDueOn }} → {{ (row as ExtensionView).requestedDueOn }}</template>
            </el-table-column>
            <el-table-column label="状态" width="80">
              <template #default="{ row }">
                <el-tag size="small" :type="(row as ExtensionView).status === 'approved' ? 'success' : (row as ExtensionView).status === 'rejected' ? 'danger' : 'warning'">
                  {{ (row as ExtensionView).statusLabel }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="理由与意见" min-width="160" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as ExtensionView).reason }}
                <span v-if="(row as ExtensionView).approvalComment" class="muted">（审批意见：{{ (row as ExtensionView).approvalComment }}）</span>
              </template>
            </el-table-column>
          </el-table>
          <p v-else class="muted">还没有延期记录<template v-if="extensions.dueOn !== null">（无次数与时长硬上限，需要时按上方入口申请）</template>。</p>
        </div>

        <!-- 根因区块（工单 04）：填报（方法指引与文本字段——不做画板）、条目列表、提交/审批/退回动作＋观察项处置入口 -->
        <div class="block">
          <h4>根因分析</h4>
          <template v-if="rootCause">
            <div class="detail-head">
              <el-tag size="small" :type="rootApprovalStatusType(rootCause.rootApprovalStatus)">
                整体审批：{{ rootApprovalStatusLabel(rootCause.rootApprovalStatus) }}
              </el-tag>
              <span v-if="rootCause.submittedAt" class="muted">
                提交 {{ fmtTime(rootCause.submittedAt) }}（{{ rootCause.submittedBy?.name ?? rootCause.submittedBy?.id ?? '—' }}）
              </span>
              <span v-if="rootCause.approvedAt" class="muted">
                批准 {{ fmtTime(rootCause.approvedAt) }}（{{ rootCause.approvedBy?.name ?? rootCause.approvedBy?.id ?? '—' }}）
              </span>
              <el-tag v-if="rootCause.categoryUpgraded" type="warning" size="small">由观察项升级（编号不变）</el-tag>
            </div>
            <p v-if="rootCause.approvalComment && rootCause.rootApprovalStatus !== 'approved'" class="muted">最近退回意见：{{ rootCause.approvalComment }}</p>

            <!-- 观察项处置：已处置展示决定事实（不提供反改）；未处置且状态达标给出入口（决定人 ledger.manage——D4） -->
            <div v-if="rootCause.observationDisposition" class="subform">
              <p class="form-title">
                观察项处置：{{ rootCause.observationDisposition.dispositionLabel }}
                <el-tag size="small" :type="rootCause.observationDisposition.disposition === 'no_action' ? 'success' : 'warning'">
                  {{ rootCause.observationDisposition.disposition === 'no_action' ? '已关闭归档' : '决定已记录' }}
                </el-tag>
              </p>
              <p>理由：{{ rootCause.observationDisposition.reason }}</p>
              <p class="muted">
                决定人：{{ rootCause.observationDisposition.by?.name ?? rootCause.observationDisposition.by?.id ?? '—' }}
                · 时间：{{ rootCause.observationDisposition.at ?? '—' }}；决定记录后不提供反改（重开属后续受控流程，当前不提供）。
              </p>
            </div>
            <div v-else-if="rootCause.can.disposeObservation" class="subform">
              <p class="form-title">观察项处置（根因已批准——三选一，理由必填）</p>
              <div v-if="canDispose" class="form-row">
                <el-button size="small" type="primary" :loading="rootBusy === 'dispose'" @click="openDisposeDialog">处置这条观察项…</el-button>
                <span class="muted">no_action（不整改关闭，理由必填，直接关闭归档）／voluntary_action（自愿整改，与发现项同流程）／upgrade（升级为发现项，编号不变、理由必填）。</span>
              </div>
              <p v-else class="muted">观察项处置由质量审计管理人员办理。</p>
            </div>

            <!-- 分析填报（rectify.execute 可编辑窗口内——can（动作口径）并权限码双闸，无权落只读分支；
                 锁定后只读展示） -->
            <div v-if="rootCause.can.edit && canExecute" class="subform">
              <p class="form-title">分析填报（方法指引与文本字段——方法仅辅助，人工判断为准，不做画板）</p>
              <div class="form-row">
                <span class="muted">分析方法</span>
                <el-select v-model="analysisForm.method" style="width: 200px">
                  <el-option label="5Why（五问法）" value="five_why" />
                  <el-option label="鱼骨图" value="fishbone" />
                  <el-option label="自由分析" value="free" />
                </el-select>
                <span class="muted">{{ METHOD_GUIDES[analysisForm.method] ?? '' }}</span>
              </div>
              <p class="muted">{{ rootCauseMethodLabel(analysisForm.method) }}——辅助方式与指引，人工判断为准。</p>
              <div class="form-row">
                <el-input v-model="analysisForm.analyst" placeholder="分析人员（必填，可填实际参与分析的人员）" style="width: 240px" />
                <el-input v-model="analysisForm.evidenceNote" placeholder="证据依据说明（可空：引用的记录、数据与访谈线索）" style="width: 320px" />
              </div>
              <el-input v-model="analysisForm.process" type="textarea" :rows="4" class="reason-input"
                placeholder="分析过程（必填：5Why（五问法）逐问、鱼骨图分类要点或自由叙述都记在这里）" />
              <!-- 一问题多根因的口径＝domain-001 第 4 条（条目号只在代码注释，不上界面） -->
              <p class="form-title" style="margin-top: 8px">根因条目（一个问题可有多条根因；顺序即保存后的排序）</p>
              <div v-for="(cause, index) in analysisForm.causes" :key="`${cause.id ?? 'new'}-${index}`" class="form-row cause-row">
                <span class="muted">{{ index + 1 }}.</span>
                <el-input v-model="cause.description" placeholder="根因描述（必填）" style="width: 320px" />
                <el-input v-model="cause.basis" placeholder="依据（可空）" style="width: 220px" />
                <el-button link size="small" :disabled="index === 0" @click="moveCause(index, -1)">上移</el-button>
                <el-button link size="small" :disabled="index === analysisForm.causes.length - 1" @click="moveCause(index, 1)">下移</el-button>
                <el-button link type="danger" size="small" @click="removeCause(index)">删除</el-button>
              </div>
              <div class="form-row">
                <el-button size="small" @click="addCause">加一条根因</el-button>
                <el-button size="small" type="primary" :loading="rootBusy === 'save'" @click="saveRootAnalysis">保存分析</el-button>
                <el-button size="small" type="success" :loading="rootBusy === 'submit'" @click="submitRootAnalysis">提交审批</el-button>
                <span class="muted">提交后至审批办结前不可编辑；保存与提交需持有整改办理权限。</span>
              </div>
            </div>
            <div v-else class="subform">
              <template v-if="rootCause.analysis">
                <p class="form-title">分析方法：{{ rootCauseMethodLabel(rootCause.analysis.method) }} · 分析人员：{{ rootCause.analysis.analyst || '—' }}</p>
                <p class="fact-text">{{ rootCause.analysis.process || '—' }}</p>
                <p v-if="rootCause.analysis.evidenceNote" class="muted">证据依据说明：{{ rootCause.analysis.evidenceNote }}</p>
              </template>
              <p v-else class="muted">
                <template v-if="rootCause.status === 'awaiting_confirmation'">确认单生效后进入根因分析阶段（当前还在待确认）。</template>
                <template v-else-if="rootCause.rootApprovalStatus === 'submitted'">根因已提交审批（提交后至审批办结前不可编辑）——等单位领导通过或退回。</template>
                <template v-else>还没有根因分析内容。</template>
              </p>
              <el-table v-if="rootCause.causes.length" :data="rootCause.causes" border size="small" class="history-table">
                <el-table-column label="#" width="46">
                  <template #default="{ $index }">{{ $index + 1 }}</template>
                </el-table-column>
                <el-table-column label="根因描述" min-width="200">
                  <template #default="{ row }">{{ (row as RootCauseView['causes'][number]).description }}</template>
                </el-table-column>
                <el-table-column label="依据" min-width="140">
                  <template #default="{ row }">{{ (row as RootCauseView['causes'][number]).basis ?? '—' }}</template>
                </el-table-column>
              </el-table>
            </div>

            <!-- 审批动作（rectify.approve——D1 单位领导；仅 submitted（待审批）显示） -->
            <div v-if="rootCause.can.approve && canApprove" class="form-row">
              <el-button size="small" type="success" :loading="rootBusy === 'approve'" @click="approveRootAnalysis">通过</el-button>
              <el-button size="small" type="danger" :loading="rootBusy === 'return'" @click="returnRootAnalysis">退回（意见必填）</el-button>
              <span class="muted">通过＝批准后锁定（分析内容与条目不得增删改）且问题转措施计划阶段；退回＝可补充后重提。</span>
            </div>
            <p v-else-if="rootCause.can.approve" class="muted">等待被审计单位负责人审批根因（需持有根因审批权限）。</p>

            <!-- 根因事件轨迹（保存/提交/通过/退回——历次提交与意见留业务事件） -->
            <el-timeline v-if="rootCause.events.length" class="root-timeline">
              <el-timeline-item v-for="e in rootCause.events" :key="e.id" :timestamp="`${fmtTime(e.occurredAt)} · ${e.actorName || '—'}`"
                :type="e.state === 'pending' ? 'warning' : undefined">
                <b>{{ rootCauseActionLabel(e.action) }}</b>
                <span v-if="e.comment" class="muted">（{{ e.comment }}）</span>
              </el-timeline-item>
            </el-timeline>
          </template>
          <p v-else class="muted">根因分析信息加载失败或问题不存在。</p>
        </div>

        <!-- 措施与执行区块（工单 05 点亮）：按根因分组列措施、创建/编辑、执行流转、证据上传下载、前提校验缺项提示 -->
        <div class="block">
          <h4>措施与执行</h4>
          <template v-if="actions">
            <p class="muted">
              责任部门与完成日期继承问题（措施不设独立期限）——当前期限：<b>{{ actions.dueOn ?? '—（确认单未生效）' }}</b>；
              措施只能挂在已批准的根因下，根因批准不锁措施的增改；问题关闭后措施只读。
            </p>

            <!-- 制定表单（rectify.execute＋视图 can 双闸——服务端口径与页面权限码两道闸） -->
            <div v-if="canExecute && actions.can.edit" class="subform">
              <p class="form-title">制定措施（挂在已批准的根因下；纠正针对已发生的不符合、预防针对潜在的不符合）</p>
              <div class="form-row">
                <el-select v-model="actionForm.rootCauseId" placeholder="选择根因" style="width: 260px">
                  <el-option v-for="g in actions.groups" :key="g.rootCauseId" :value="g.rootCauseId"
                    :label="`根因 ${g.sortOrder}：${g.description}`" />
                </el-select>
                <el-select v-model="actionForm.actionType" style="width: 130px">
                  <el-option v-for="(label, code) in ACTION_TYPE_LABELS" :key="code" :value="code" :label="label" />
                </el-select>
                <el-button size="small" type="primary" :loading="actionBusy === 'create'" @click="submitCreateAction">制定</el-button>
              </div>
              <el-input v-model="actionForm.description" type="textarea" :rows="2" class="reason-input"
                placeholder="措施描述（必填）" />
            </div>
            <p v-else-if="actions.rootApprovalStatus !== 'approved'" class="muted">
              根因批准后在这里制定措施（当前整体审批：{{ rootApprovalStatusLabel(actions.rootApprovalStatus) }}）。
            </p>
            <p v-else-if="actions.status === 'closed'" class="muted">问题已关闭，措施只读。</p>

            <!-- 按根因分组列措施（执行状态、执行说明、证据与事件轨迹） -->
            <div v-for="g in actions.groups" :key="g.rootCauseId" class="subform">
              <p class="form-title">根因 {{ g.sortOrder }}：{{ g.description }}</p>
              <div v-for="row in g.actions" :key="row.id" class="action-row">
                <div class="detail-head">
                  <el-tag size="small" :type="actionTypeType(row.actionType)">{{ row.actionTypeLabel }}</el-tag>
                  <el-tag size="small" :type="actionExecutionStatusType(row.executionStatus)">{{ row.executionStatusLabel }}</el-tag>
                  <span class="action-desc">{{ row.description }}</span>
                  <span v-if="row.completedAt" class="muted">完成于 {{ fmtTime(row.completedAt) }}</span>
                </div>
                <p class="muted">执行说明：{{ row.executionNote ?? '—（未填写）' }}</p>
                <!-- 执行动作（rectify.execute＋视图 can 双闸；流转不可跳级——服务层校验） -->
                <div v-if="canExecute && actions.can.edit" class="form-row">
                  <el-button v-if="row.executionStatus === 'planned'" size="small" type="primary"
                    :loading="actionBusy === `transition-${row.id}`" @click="startAction(row)">转执行中</el-button>
                  <el-button v-if="row.executionStatus === 'in_progress'" size="small" type="success"
                    :loading="actionBusy === `transition-${row.id}`" @click="completeAction(row)">转完成</el-button>
                  <el-button size="small" :loading="actionBusy === `note-${row.id}`" @click="editActionNote(row)">维护执行说明</el-button>
                  <el-button size="small" :loading="actionBusy === `evidence-${row.id}`" @click="pickEvidence(row)">上传执行证据</el-button>
                </div>
                <!-- 证据清单（下载与预览需下载权限；成功记操作日志） -->
                <div v-if="row.evidence.length" class="evidence-list">
                  <span v-for="file in row.evidence" :key="file.fileId" class="evidence-item">
                    {{ file.fileName }}（{{ file.mediaTypeLabel }}）
                    <template v-if="canDownload">
                      <a class="link" :href="evidenceUrl(row.id, file.fileId)" download>下载</a>
                      <a class="link" :href="evidenceUrl(row.id, file.fileId, 'inline')" target="_blank" rel="noopener">预览</a>
                    </template>
                    <span v-else class="muted">（需下载权限）</span>
                  </span>
                </div>
                <!-- 措施事件轨迹（制定/修改/流转/证据——历次留业务事件） -->
                <el-timeline v-if="row.events.length" class="action-timeline">
                  <el-timeline-item v-for="e in row.events" :key="e.id" :timestamp="`${fmtTime(e.occurredAt)} · ${e.actorName || '—'}`">
                    <b>{{ actionEventLabel(e.action) }}</b>
                    <span v-if="e.comment" class="muted">（{{ e.comment }}）</span>
                  </el-timeline-item>
                </el-timeline>
              </div>
              <p v-if="g.actions.length === 0" class="muted">这条根因下还没有措施。</p>
            </div>
            <p v-if="actions.groups.length === 0" class="muted">还没有根因条目（先在上方根因区块填报并批准）。</p>

            <!-- 提交验证材料区块（工单 06 点亮）：前提预检缺项逐条定位（工单 05 建的预检）＋提交动作＋
                 验证单状态与历次材料展示＋另附材料上传（rectify.execute——服务端 can 双闸） -->
            <div class="subform">
              <p class="form-title">提交验证材料</p>
              <div v-if="canExecute" class="form-row">
                <el-button size="small" :loading="actionBusy === 'precheck'" @click="precheckReadiness">预检提交条件</el-button>
                <span class="muted">全部措施完成、每条有执行说明、每条至少一条证据附件，且确认单已生效——缺项逐条报出。</span>
              </div>
              <el-alert v-if="readiness" :type="readiness.ready ? 'success' : 'warning'" :closable="false" class="readiness-alert"
                :title="readiness.ready ? '条件齐备：可提交验证材料' : `还有 ${readiness.missing.length} 项缺件——逐条补齐后才能提交验证材料`" />
              <ul v-if="readiness && !readiness.ready" class="missing-list">
                <li v-for="(item, index) in readiness.missing" :key="index">{{ item }}</li>
              </ul>

              <!-- 验证单事实（已提交过）：状态、历次与另附材料 -->
              <template v-if="verification?.verification">
                <div class="form-row">
                  <el-tag size="small" :type="verificationStatusType(verification.verification.status)">
                    验证单 {{ verification.verification.number }}：{{ verificationStatusLabel(verification.verification.status) }}
                  </el-tag>
                  <span class="muted">历次验证记录 {{ verification.records.length }} 条（失败退回后重新整改可在此再提，追加记录）。</span>
                </div>
                <div v-if="verification.materials.length" class="evidence-list">
                  <span v-for="file in verification.materials" :key="file.fileId" class="evidence-item">
                    {{ file.fileName }}（{{ file.mediaTypeLabel }} · {{ formatBytes(file.byteSize) }}）
                    <template v-if="canDownload">
                      <a class="link" :href="materialUrl(file.fileId)" download>下载</a>
                      <a class="link" :href="materialUrl(file.fileId, 'inline')" target="_blank" rel="noopener">预览</a>
                    </template>
                    <span v-else class="muted">（需下载权限）</span>
                  </span>
                </div>
                <div v-if="canExecute && verification.can.upload" class="form-row">
                  <el-button size="small" :loading="actionBusy === 'material-upload'" @click="pickMaterial">另附验证材料</el-button>
                  <span class="muted">另附材料随验证单（下载与预览记操作日志）；提交时已把根因/措施/证据/期限快照随当次记录定格。</span>
                </div>
              </template>

              <!-- 提交动作（rectify.execute＋服务端 can 双闸；缺项先按预检结果提前拦，服务端仍逐条把关） -->
              <div v-if="canExecute && verification?.can.submit" class="form-row">
                <el-button size="small" type="primary" :loading="actionBusy === 'submit-materials'" @click="submitVerificationMaterials">提交验证材料</el-button>
                <span class="muted">首提生成验证单与第 1 条验证记录（一问题一份验证单），问题转待验证；验证办理在整改验证页。</span>
              </div>
              <p v-else-if="verification?.verification?.status === 'awaiting_verification'" class="muted">
                已提交、待验证（同一验证单同时只有一条待验证记录——上一次有结论才能再提）；验证办理在整改验证页。
              </p>
            </div>
          </template>
          <p v-else class="muted">措施信息加载失败或问题不存在。</p>
          <!-- 证据上传共用一个隐藏文件输入（当前目标措施存 evidenceActionId——照台账页附件上传的写法） -->
          <input ref="evidenceInput" type="file" class="file-input" @change="onEvidenceFile">
          <!-- 另附验证材料的隐藏文件输入（工单 06——随验证单上传） -->
          <input ref="materialInput" type="file" class="file-input" @change="onMaterialFile">
        </div>
      </div>
      <div v-else-if="panelLoading" class="muted">正在加载…</div>
    </el-drawer>
  </div>
</template>

<style scoped>
.rectify-page { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 6px; }
.head-note { margin-bottom: 10px; flex: none; }
.filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; flex: none; }
.push { margin-left: auto; }
.muted { color: #909399; font-size: 12px; }
.issue-code { font-family: Consolas, Menlo, monospace; }
.detail { display: flex; flex-direction: column; gap: 4px; }
.detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.block { margin-top: 10px; }
.block h4 { margin: 0 0 6px; font-size: 14px; }
.block p { margin: 0 0 4px; font-size: 13px; line-height: 1.7; }
.workdays-title { margin-top: 6px; }
.workdays { display: flex; flex-wrap: wrap; gap: 6px; }
.workday {
  padding: 1px 8px; font-size: 12px; font-family: Consolas, Menlo, monospace;
  border: 1px solid #dcdfe6; border-radius: 3px; color: #606266; background: #f5f7fa;
}
.workday.due { border-color: var(--el-color-primary); color: var(--el-color-primary); background: var(--el-color-primary-light-9); font-weight: 600; }
.subform { margin-top: 8px; padding: 8px; border: 1px solid #e4e7ed; border-radius: 4px; }
.subform p { margin: 0 0 6px; font-size: 13px; line-height: 1.7; }
.form-title { font-weight: 600; }
.form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.reason-input { margin-top: 6px; }
.pending-box { border-color: var(--el-color-warning-light-5); }
.history-table { margin-top: 8px; }
.cause-row { flex-wrap: nowrap; }
.root-timeline { margin-top: 10px; padding-left: 4px; }
.root-timeline :deep(.el-timeline-item__timestamp) { font-size: 12px; }
.action-row { margin-top: 8px; padding: 6px 8px; border: 1px dashed #e4e7ed; border-radius: 4px; }
.action-desc { font-size: 13px; }
.evidence-list { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.evidence-item { font-size: 12px; color: #606266; }
.link { color: var(--el-color-primary); text-decoration: none; margin-left: 4px; }
.action-timeline { margin-top: 6px; padding-left: 4px; }
.action-timeline :deep(.el-timeline-item__timestamp) { font-size: 12px; }
.readiness-alert { margin-top: 6px; }
.missing-list { margin: 6px 0 0; padding-left: 18px; font-size: 12px; color: #606266; line-height: 1.8; }
.file-input { display: none; }
</style>
