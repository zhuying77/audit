<script setup lang="ts">
// 人工校核工作台（T3）：左「原文」右「解析值/修正表单」逐条对照；处置残余；确认。
// 路由 /items/import-review，与导入页平级：放在 items/import/ 目录下会被框架当成导入页的嵌套子页面，导入页没有出口，无法显示。
// 原则与接口一致：解析原值只读留痕；有未处置残余或必填缺失的条款不能确认；批量确认不悄悄跳过。
import { h } from 'vue'
import type {
  ConfirmManyResult, ResidualTarget, ReviewItemDetail, ReviewItemView, ReviewOverview, ReviewStatus,
} from '~~/server/utils/review-service'
import type { Provision } from '~~/server/utils/ism-parser'
import type { BatchDetail } from '~~/server/utils/import-service'
import { RESIDUAL_TARGET_OPTIONS, toForm, toProvision, type ProvisionForm } from '~/utils/review-form'
import { confidenceTag, fmtTime, markerLabel, MARKER_OPTIONS, natureLabel, reviewStatusTag } from '~/utils/standard-labels'
import { errorReason as reason } from '~/utils/error-reason'

const route = useRoute()
useHead({ title: '标准导入 · 人工校核' })
const batchId = computed(() => Number(route.query.batch))
const reviewUrl = computed(() => `/api/import/batches/${batchId.value}/review`)
/** 批次原件存档的下载地址：只带批次号，存档路径由服务端从库里取 */
const archiveUrl = computed(() => `/api/import/batches/${batchId.value}/archive`)
/** 批次原件下载的按人授权（M1（里程碑 1）工单 02）：两页共用一份，见 app/composables/archive-download-permission.ts */
const { canDownloadArchive, hint: archiveHint } = useArchiveDownloadPermission()
/** 标准导入写操作的按人授权（M1（里程碑 1）工单 03）：保存修正、处置残余、确认、批量确认、发布的入口只对有权限的人显示，
 *  见 app/composables/standard-import-permission.ts；条款与残余的只读对照不受影响 */
const { canImportStandard, hint: importHint } = useStandardImportPermission()

const overview = ref<ReviewOverview | null>(null)
const batchInfo = ref<BatchDetail | null>(null)
const detail = ref<ReviewItemDetail | null>(null)
const form = ref<ProvisionForm | null>(null)
const loading = ref(false)
/** 正在提交的请求数。提交期间锁定编辑：响应回来后会刷新表单，等待期间的修改会被覆盖掉 */
const acting = ref(0)
const busy = computed(() => acting.value > 0)
async function submit(run: () => Promise<void>) {
  acting.value += 1
  try {
    await run()
  } finally {
    acting.value -= 1
  }
}
const loadError = ref<string | null>(null)
const statusFilter = ref<'all' | ReviewStatus>('all')
const onlyAttention = ref(false)
const absorbTarget = reactive<Record<number, ResidualTarget>>({})
const ignoreNote = reactive<Record<number, string>>({})

/** 表单相对已加载的条款是否有改动（两边都按表单形态比较） */
const dirty = computed(() =>
  !!detail.value && !!form.value && JSON.stringify(toForm(detail.value.provision)) !== JSON.stringify(form.value))

const visibleItems = computed(() =>
  (overview.value?.items ?? []).filter((i) =>
    (statusFilter.value === 'all' || i.reviewStatus === statusFilter.value) && (!onlyAttention.value || i.needsAttention)))
const countOf = (s: ReviewStatus) => overview.value?.byStatus[s] ?? 0
const reviewedCount = computed(() => overview.value ? countOf('confirmed') + countOf('corrected') : 0)
const reviewedPercent = computed(() => overview.value?.total ? Math.round((reviewedCount.value / overview.value.total) * 100) : 0)
/** 现在就可以被批量确认的条款数。口径由服务端给出（待校核、无未处置残余、必填内容齐全），页面不自己另算一套 */
const batchConfirmable = computed(() => (overview.value?.items ?? []).filter((i) => i.confirmable).length)
/** 待校核、但现在还不能被确认的条款数（有未处置残余或必填内容缺失） */
const batchBlocked = computed(() =>
  (overview.value?.items ?? []).filter((i) => i.reviewStatus === 'pending' && !i.confirmable).length)

async function loadOverview() {
  const url: string = reviewUrl.value
  overview.value = await $fetch<ReviewOverview>(url)
}

/** 请求序号：连续切换条款时，先发出、后返回的响应不能盖掉后选的条款 */
let loadSeq = 0
async function loadItem(id: number) {
  const seq = ++loadSeq
  loading.value = true
  try {
    const url: string = `${reviewUrl.value}/${id}`
    const loaded = await $fetch<ReviewItemDetail>(url)
    if (seq !== loadSeq) return // 已经过期：用户期间选了别的条款
    const switched = detail.value?.id !== id
    detail.value = loaded
    form.value = toForm(loaded.provision)
    // 换了条款才清空残余行的输入；同一条款刷新时保留（用户可能正在为其他行填写原因）
    if (switched) {
      for (const k of Object.keys(absorbTarget)) delete absorbTarget[Number(k)]
      for (const k of Object.keys(ignoreNote)) delete ignoreNote[Number(k)]
    }
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}
async function refresh() {
  if (!detail.value) return
  const id = detail.value.id
  await Promise.all([loadItem(id), loadOverview()])
}

/** 有未保存的修正时，拦住会重置表单的操作（处置残余、批量确认），避免静默丢掉用户正在填写的内容 */
function guardUnsaved(action: string): boolean {
  if (!dirty.value) return false
  ElMessage.warning(`当前条款有未保存的修正，请先保存修正，再${action}`)
  return true
}

/**
 * 切换条款（用户点击）。提交进行中不切换：响应回来后会刷新当前条款。
 * 「保存并下一条待校核」保存成功后的内部跳转不经这里（见 save）——不能给用户点击开锁：
 * 内部加载期间若放行点选，提交锁会随先返回的那次加载释放，这期间的输入会被后返回的响应覆盖掉。
 */
async function selectItem(id: number) {
  if (detail.value?.id === id) return
  if (busy.value) return
  if (dirty.value) {
    try {
      await ElMessageBox.confirm('当前条款有未保存的修正，切换后将丢失。', '有未保存的修正', {
        confirmButtonText: '放弃修正并切换', cancelButtonText: '留在本条', type: 'warning',
      })
    } catch { return }
  }
  try {
    await loadItem(id)
  } catch (err) {
    ElMessage.error(reason(err))
  }
}

async function save(andNext = false) {
  if (!detail.value || !form.value) return
  await submit(async () => {
    try {
      const url: string = `${reviewUrl.value}/${detail.value?.id}`
      await $fetch<ReviewItemView>(url, { method: 'PATCH', body: { provision: toProvision(form.value!) } })
      ElMessage.success('修正已保存，解析原值保留不动')
      await refresh()
      if (andNext) {
        // 在锁内直接加载下一条待校核，加载完才解锁。不能先解锁再切换：下一条加载完成之前表单是
        // 可编辑的，这期间的输入会在加载完成时被覆盖掉。也不经 selectItem——它面向用户点击；
        // 此刻表单刚保存过是干净的，直接加载即可，且整个窗口期对用户点选保持关闭。
        const next = nextPendingId()
        if (next === null) ElMessage.success('本批次没有待校核的条款了')
        else await loadItem(next)
      }
    } catch (err) {
      ElMessage.error(reason(err))
    }
  })
}

async function confirmCurrent() {
  if (!detail.value) return
  if (dirty.value) {
    ElMessage.warning('请先保存修正，再确认本条')
    return
  }
  if (detail.value.confirmBlocker) {
    ElMessage.warning(detail.value.confirmBlocker)
    return
  }
  const itemId = detail.value.id
  await submit(async () => {
    try {
      const url: string = `${reviewUrl.value}/${itemId}/confirm`
      const r = await $fetch<ReviewItemView>(url, { method: 'POST', body: {} })
      ElMessage.success(`${r.code} 已确认`)
      await refresh()
    } catch (err) {
      ElMessage.error(reason(err))
    }
  })
}

async function absorbResidual(index: number) {
  if (guardUnsaved('处置残余')) return
  const target = absorbTarget[index]
  if (!target) {
    ElMessage.warning('请先选择补录到哪个字段')
    return
  }
  await submit(async () => {
    try {
      const url: string = `${reviewUrl.value}/${detail.value?.id}/residuals`
      await $fetch<ReviewItemView>(url, { method: 'POST', body: { index, action: 'absorbed', target } })
      ElMessage.success('已补录')
      await refresh()
    } catch (err) {
      ElMessage.error(reason(err))
    }
  })
}
async function ignoreResidual(index: number) {
  if (guardUnsaved('处置残余')) return
  const note = (ignoreNote[index] ?? '').trim()
  if (!note) {
    ElMessage.warning('忽略残余必须填写原因')
    return
  }
  await submit(async () => {
    try {
      const url: string = `${reviewUrl.value}/${detail.value?.id}/residuals`
      await $fetch<ReviewItemView>(url, { method: 'POST', body: { index, action: 'ignored', note } })
      ElMessage.success('已记录忽略及原因')
      await refresh()
    } catch (err) {
      ElMessage.error(reason(err))
    }
  })
}

async function confirmMany() {
  if (!overview.value || guardUnsaved('批量确认')) return
  const blocked = batchBlocked.value
  try {
    await ElMessageBox.confirm(
      `将确认 ${batchConfirmable.value} 条「待校核且可以确认」的条款。` +
      (blocked ? `另有 ${blocked} 条待校核但现在不能确认（有未处置残余或必填内容缺失），不会被确认。` : ''),
      '批量确认', { confirmButtonText: '确认', cancelButtonText: '取消' })
  } catch { return }
  await submit(async () => {
    try {
      const url: string = `${reviewUrl.value}/confirm-batch`
      const r = await $fetch<ConfirmManyResult>(url, { method: 'POST' })
      await loadOverview()
      const real = r.skipped.filter((s) => s.reason !== '不是待校核状态')
      const done = r.skipped.length - real.length
      if (real.length) {
        // 用结构化节点渲染结果，不拼接 HTML（超文本标记语言）字符串
        await ElMessageBox.alert(h('div', null, [
          h('p', null, ['已确认 ', h('b', null, String(r.confirmed)), ' 条；未确认 ', h('b', null, String(real.length)), ' 条，需逐条处理：']),
          h('ul', { style: 'max-height:260px;overflow:auto;margin:6px 0;padding-left:20px' },
            real.slice(0, 12).map((s) => h('li', null, [h('b', null, `${s.code}：`), s.reason]))
              .concat(real.length > 12 ? [h('li', { style: 'color:#909399' }, `……其余 ${real.length - 12} 条，可在左侧把状态筛选为「待校核」查看`)] : [])),
          done ? h('p', { style: 'color:#909399;font-size:12px' }, `另有 ${done} 条此前已是「已确认 / 已修正」，未重复处理。`) : null,
        ]), '批量确认结果', { confirmButtonText: '知道了' })
      } else {
        ElMessage.success(`已确认 ${r.confirmed} 条` + (done ? `；${done} 条此前已校核，未重复处理` : ''))
      }
      await refresh()
    } catch (err) {
      ElMessage.error(reason(err))
    }
  })
}

function stepBy(delta: number) {
  const next = visibleItems.value[currentAt.value + delta]
  if (next) selectItem(next.id)
}
/** 当前条款在左侧可见列表里的位置；不在列表里（被筛选掉）时为 -1 */
const currentAt = computed(() => visibleItems.value.findIndex((i) => i.id === detail.value?.id))
const canStepBack = computed(() => currentAt.value > 0)
const canStepForward = computed(() => currentAt.value >= 0 && currentAt.value < visibleItems.value.length - 1)
/** 环形顺序上的下一条待校核的编号；没有则 null。只查概览数据，不做任何加载 */
function nextPendingId(): number | null {
  const items = overview.value?.items ?? []
  const at = items.findIndex((i) => i.id === detail.value?.id)
  const ordered = [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0))]
  return ordered.find((i) => i.reviewStatus === 'pending')?.id ?? null
}

/** 用户点的「下一条待校核」：有未保存修正时 selectItem 会先确认，不会静默丢弃 */
async function gotoNextPending() {
  const next = nextPendingId()
  if (next === null) ElMessage.success('本批次没有待校核的条款了')
  else await selectItem(next)
}

const targetLabel = (t: ResidualTarget) => RESIDUAL_TARGET_OPTIONS.find((o) => o.value === t)?.label ?? t
/** 补录按钮的文字：选了目标字段就显示字段名 */
const absorbLabel = (index: number) => {
  const target = absorbTarget[index]
  return target ? targetLabel(target) : '该字段'
}
const subsectionOptions = computed(() => (batchInfo.value?.subsections ?? []).map((s) => `${s.code} ${s.title}`))

/** 只读展示一个条款的九字段（用于「解析原值」对照） */
const parsedRows = computed(() => {
  const p: Provision | undefined = detail.value?.parsed
  if (!p) return []
  return [
    { label: '子部分', value: p.subsection ?? '—' },
    { label: '性质', value: natureLabel(p.nature) },
    { label: '条款标记', value: p.markers.map(markerLabel).join('　') || '无' },
    { label: '标准要求', value: p.text ?? '—' },
    { label: '审计行动', value: p.actions.map((a) => `☐ ${a}`).join('\n') || '无' },
    { label: '指导材料', value: p.guidance ?? '无' },
    { label: '成熟度评估', value: p.maturity
      ? [`期望结果：${p.maturity.desired ?? '—'}`, `适用性考虑：${p.maturity.suitability ?? '—'}`,
        ...p.maturity.tiers.map((t) => `${t.level}：` + t.items.map((i) => `${i.seq} ${i.text}`).join('；'))].join('\n')
      : '不适用' },
  ]
})

onMounted(async () => {
  if (!Number.isInteger(batchId.value) || batchId.value <= 0) {
    loadError.value = '缺少批次编号。请从「标准导入 → 解析预览」进入人工校核。'
    return
  }
  loading.value = true
  try {
    const [overviewUrl, batchUrl]: [string, string] = [reviewUrl.value, `/api/import/batches/${batchId.value}`]
    const [ov, info] = await Promise.all([$fetch<ReviewOverview>(overviewUrl), $fetch<BatchDetail>(batchUrl)])
    overview.value = ov
    batchInfo.value = info
    const first = ov.items[0]
    if (first) await loadItem(first.id)
  } catch (err) {
    loadError.value = reason(err)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="review">
    <h2>标准导入 · 人工校核</h2>
    <ImportSteps :step="3" />

    <!-- M1（里程碑 1）工单 03：没有标准导入写权限的人仍可进本台对照条款与原文（读取接口只要登录），页面顶部说明一句；受控按钮按权限显示 -->
    <el-alert v-if="!canImportStandard" type="info" :closable="false" class="import-perm-hint" :title="importHint" />

    <el-result v-if="loadError" icon="warning" title="无法打开校核工作台" :sub-title="loadError">
      <template #extra><el-button type="primary" @click="navigateTo('/items/import')">返回标准导入</el-button></template>
    </el-result>

    <template v-else-if="overview && batchInfo">
      <!-- 概览与进度 -->
      <el-card shadow="never" class="overview">
        <div class="overview-head">
          <div>
            <b>批次 {{ batchInfo.batch.id }}</b> · {{ batchInfo.batch.fileName }} · 导入人 {{ batchInfo.batch.importer }} · {{ fmtTime(batchInfo.batch.importTime) }}
            <el-tag v-if="!batchInfo.archiveExists" type="danger" size="small">原件存档缺失</el-tag>
            <!-- M1（里程碑 1）工单 02：下载按人授权——链接只对持有「下载标准导入批次原件」权限的人显示，没有权限的看到一句说明 -->
            <template v-else-if="batchId">
              <a v-if="canDownloadArchive" class="archive-link" :href="archiveUrl" download>下载批次原件</a>
              <span v-else class="muted">{{ archiveHint }}</span>
            </template>
          </div>
          <div class="overview-actions">
            <el-button :disabled="busy" @click="navigateTo({ path: '/items/import', query: { batch: batchId } })">查看解析预览</el-button>
            <el-button v-if="canImportStandard" type="primary" plain :disabled="!batchConfirmable" @click="confirmMany">
              批量确认可确认的条款（{{ batchConfirmable }}）
            </el-button>
            <el-tooltip v-if="canImportStandard" :content="countOf('pending') > 0 ? `还有 ${countOf('pending')} 条待校核，全部校核完成后才能发布` : '进入第④步：确认残余知悉并发布入库'" placement="bottom">
              <span>
                <el-button type="primary" plain :disabled="countOf('pending') > 0"
                  @click="navigateTo({ path: '/items/import', query: { batch: batchId, step: 'publish' } })">
                  发布入库
                </el-button>
              </span>
            </el-tooltip>
          </div>
        </div>
        <div class="progress-row">
          <el-progress :percentage="reviewedPercent" :stroke-width="12" class="progress" />
          <span class="counts">
            待校核 <b>{{ countOf('pending') }}</b> · 已确认 <b>{{ countOf('confirmed') }}</b> · 已修正 <b>{{ countOf('corrected') }}</b> · 共 {{ overview.total }} 条
          </span>
        </div>
        <div class="flags">
          <!-- 「未处置残余」「待校核但不能确认」是处置进度；置信标记描述的是解析时的情况，两者分开显示，避免处置完了还看着像有事没做 -->
          <el-tag v-if="overview.openResiduals" type="warning" size="small">未处置残余 {{ overview.openResiduals }} 行</el-tag>
          <el-tag v-if="batchBlocked" type="danger" size="small">待校核但现在不能确认 {{ batchBlocked }} 条</el-tag>
          <el-tag v-if="overview.annexCount" type="info" size="small">含附件的条款 {{ overview.annexCount }} 条（未提取内容）</el-tag>
          <el-tag v-for="(n, c) in overview.byConfidence" :key="c" v-show="n && c !== 'ok'" :type="confidenceTag(String(c)).type" size="small" effect="plain">
            解析时置信：{{ confidenceTag(String(c)).label }} {{ n }}
          </el-tag>
          <span v-if="!overview.openResiduals && !batchBlocked" class="muted">没有待处理的残余，待校核的条款都可以确认。</span>
        </div>
      </el-card>

      <div class="workbench">
        <!-- 左：条款列表 -->
        <aside class="list-pane">
          <div class="list-tools">
            <el-radio-group v-model="statusFilter" size="small">
              <el-radio-button value="all">全部 {{ overview.total }}</el-radio-button>
              <el-radio-button value="pending">待校核 {{ countOf('pending') }}</el-radio-button>
              <el-radio-button value="confirmed">已确认 {{ countOf('confirmed') }}</el-radio-button>
              <el-radio-button value="corrected">已修正 {{ countOf('corrected') }}</el-radio-button>
            </el-radio-group>
            <el-checkbox v-model="onlyAttention" class="attention-toggle">仅看需关注</el-checkbox>
          </div>
          <div class="list">
            <div v-for="i in visibleItems" :key="i.id" class="list-item" :class="{ active: i.id === detail?.id }" @click="selectItem(i.id)">
              <div class="list-item-head">
                <b>{{ i.code }}</b>
                <el-tag size="small" :type="reviewStatusTag(i.reviewStatus).type" effect="plain">{{ reviewStatusTag(i.reviewStatus).label }}</el-tag>
              </div>
              <div class="list-item-flags">
                <el-tag v-if="i.confidence !== 'ok'" size="small" :type="confidenceTag(i.confidence).type">{{ confidenceTag(i.confidence).label }}</el-tag>
                <el-tag v-if="i.openResiduals" size="small" type="warning">未处置残余 {{ i.openResiduals }}</el-tag>
                <el-tag v-if="i.hasAnnex" size="small" type="info" effect="plain">有附件</el-tag>
              </div>
              <p class="list-item-text en">{{ i.textPreview }}…</p>
            </div>
            <p v-if="!visibleItems.length" class="muted list-empty">没有符合条件的条款。</p>
          </div>
        </aside>

        <!-- 右：对照工作区 -->
        <section v-if="detail && form" class="compare">
          <div class="compare-head">
            <div>
              <b class="code">{{ detail.code }}</b>
              <el-tag size="small" :type="reviewStatusTag(detail.reviewStatus).type" class="gap">{{ reviewStatusTag(detail.reviewStatus).label }}</el-tag>
              <el-tag size="small" :type="confidenceTag(detail.confidence).type" class="gap">{{ confidenceTag(detail.confidence).label }}</el-tag>
              <el-tooltip v-if="detail.hasAnnex && canDownloadArchive" content="条款主表里有图片或嵌入对象，未提取内容；点此打开批次原件核对。" placement="bottom">
                <a class="archive-link gap" :href="archiveUrl" download>有附件，见批次原件</a>
              </el-tooltip>
              <span v-if="detail.hasAnnex && !canDownloadArchive" class="muted gap">{{ archiveHint }}</span>
              <span v-if="detail.reviewer" class="muted gap">校核人 {{ detail.reviewer }} · {{ fmtTime(detail.reviewedAt) }}</span>
            </div>
            <div>
              <el-button size="small" :disabled="busy || !canStepBack" @click="stepBy(-1)">上一条</el-button>
              <el-button size="small" :disabled="busy || !canStepForward" @click="stepBy(1)">下一条</el-button>
              <el-button size="small" link type="primary" :disabled="busy" @click="gotoNextPending">下一条待校核</el-button>
            </div>
          </div>
          <el-alert v-if="detail.confirmBlocker" type="warning" :closable="false" class="blocker" :title="`暂时不能确认：${detail.confirmBlocker}`" />
          <el-alert v-if="dirty" type="info" :closable="false" class="blocker" title="有未保存的修正" />

          <div class="compare-body">
            <!-- 左源文 -->
            <div class="source-pane">
              <div class="pane-title">原文（条款主表内的段落，按原顺序）</div>
              <div class="source-lines">
                <div v-for="(line, n) in detail.sourceLines" :key="n" class="source-line">
                  <span class="line-no">{{ n + 1 }}</span><span class="en">{{ line }}</span>
                </div>
                <p v-if="!detail.sourceLines.length" class="muted">本批次导入时没有保存原文段落。</p>
              </div>
            </div>

            <!-- 右解析值 / 修正表单 -->
            <div class="form-pane">
              <div class="pane-title">解析值（可修正；解析原值保留不动）</div>
              <!-- 表单、残余处置、解析原值放在同一个内部滚动区，操作按钮固定在本栏底部，三栏同高 -->
              <div class="form-stage">
              <div v-if="busy" class="busy-mask">正在提交，请稍候…</div>
              <!-- 提交进行中禁用表单：响应回来后会刷新，等待期间的键盘输入也会被覆盖掉。遮罩拦鼠标，禁用拦键盘 -->
              <fieldset class="form-fields" :disabled="busy">
              <div class="form-scroll">
              <div class="form-body">
                <div class="field">
                  <label>子部分</label>
                  <el-select v-model="form.subsection" filterable allow-create style="width: 100%">
                    <el-option v-for="s in subsectionOptions" :key="s" :label="s" :value="s" />
                  </el-select>
                </div>
                <div class="field">
                  <label>性质（决定审计时开发现项还是观察项）</label>
                  <el-radio-group v-model="form.nature">
                    <el-radio-button value="S">强制（shall）</el-radio-button>
                    <el-radio-button value="RP">建议（should）</el-radio-button>
                  </el-radio-group>
                </div>
                <div class="field">
                  <label>条款标记</label>
                  <el-checkbox-group v-model="form.markers">
                    <el-checkbox v-for="m in MARKER_OPTIONS" :key="m" :value="m">{{ markerLabel(m) }}</el-checkbox>
                  </el-checkbox-group>
                </div>
                <div class="field">
                  <label>标准要求（英文原文）</label>
                  <el-input v-model="form.text" type="textarea" :autosize="{ minRows: 3, maxRows: 10 }" class="en" />
                </div>
                <div class="field">
                  <label>审计行动（{{ form.actions.length }} 项）</label>
                  <div v-for="(a, i) in form.actions" :key="i" class="row-list">
                    <span class="box">☐</span>
                    <el-input v-model="form.actions[i]" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" class="en" />
                    <el-button size="small" link type="danger" @click="form.actions.splice(i, 1)">删除</el-button>
                  </div>
                  <el-button size="small" link type="primary" @click="form.actions.push('')">添加一项</el-button>
                </div>
                <div class="field">
                  <label>指导材料</label>
                  <el-input v-model="form.guidance" type="textarea" :autosize="{ minRows: 3, maxRows: 12 }" class="en" />
                </div>
                <div class="field">
                  <label>成熟度评估</label>
                  <ReviewMaturityEditor v-model="form.maturity" />
                </div>
              </div>

              <!-- 残余处置 -->
              <div class="residual-pane">
                <div class="pane-title">未识别残余（{{ detail.residuals.length }} 行，未处置 {{ detail.openResiduals }} 行）</div>
                <p v-if="!detail.residuals.length" class="muted">无。</p>
                <div v-for="r in detail.residuals" :key="r.index" class="residual">
                  <div class="residual-text"><code>{{ r.where }}</code>　<span class="en">{{ r.line }}</span></div>
                  <div v-if="r.disposition" class="residual-done">
                    <el-tag size="small" :type="r.disposition.action === 'absorbed' ? 'success' : 'info'">
                      {{ r.disposition.action === 'absorbed' ? '已补录' : '已忽略' }}
                    </el-tag>
                    {{ r.disposition.note }}
                  </div>
                  <div v-else-if="canImportStandard" class="residual-actions">
                    <el-select v-model="absorbTarget[r.index]" placeholder="补录到…" size="small" style="width: 150px">
                      <el-option v-for="o in RESIDUAL_TARGET_OPTIONS" :key="o.value" :label="o.label" :value="o.value" />
                    </el-select>
                    <el-button size="small" type="primary" plain @click="absorbResidual(r.index)">补录到{{ absorbLabel(r.index) }}</el-button>
                    <el-input v-model="ignoreNote[r.index]" size="small" placeholder="忽略的原因（必填）" style="flex: 1; min-width: 180px" />
                    <el-button size="small" @click="ignoreResidual(r.index)">忽略</el-button>
                  </div>
                </div>
              </div>

              <!-- 解析原值对照 -->
              <el-collapse v-if="detail.revised" class="parsed-pane">
                <el-collapse-item name="parsed">
                  <template #title>查看解析原值（修正前的值，保留作留痕）</template>
                  <el-descriptions :column="1" border size="small">
                    <el-descriptions-item v-for="row in parsedRows" :key="row.label" :label="row.label">
                      <span class="en pre">{{ row.value }}</span>
                    </el-descriptions-item>
                  </el-descriptions>
                </el-collapse-item>
              </el-collapse>
              </div>
              </fieldset>
              </div>

              <div class="actions">
                <el-button v-if="canImportStandard" :disabled="!dirty || busy" :loading="busy" @click="save(false)">保存修正</el-button>
                <el-button v-if="canImportStandard" :disabled="!dirty || busy" :loading="busy" @click="save(true)">保存并下一条待校核</el-button>
                <el-button v-if="canImportStandard" type="primary" :disabled="busy || dirty || !!detail.confirmBlocker" @click="confirmCurrent">确认本条</el-button>
                <span v-if="!canImportStandard" class="muted">{{ importHint }}</span>
              </div>
            </div>
          </div>
        </section>
        <el-empty v-else description="请选择左侧条款" />
      </div>
    </template>
    <el-skeleton v-else :rows="8" animated class="loading" />
  </div>
</template>

<style scoped>
.review { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.import-perm-hint { margin-bottom: 12px; }
.gap { margin-left: 8px; }
.archive-link { font-size: 12px; }
.muted { color: #909399; font-size: 12px; }
.en { font-size: 13px; line-height: 1.6; }
.pre { white-space: pre-line; }
.overview { flex: none; margin-bottom: 12px; }
.overview-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.overview-actions { display: flex; gap: 8px; }
.progress-row { display: flex; align-items: center; gap: 16px; margin: 12px 0 8px; }
.progress { flex: 1; }
.counts { white-space: nowrap; font-size: 13px; }
.flags { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
/* 工作台占满页面剩余高度；三栏同高，各自内部滚动，保证左源文与右解析值始终同屏对照 */
.workbench { flex: 1; min-height: 0; display: flex; gap: 12px; align-items: stretch; }
.list-pane { width: 290px; flex: none; display: flex; flex-direction: column; min-height: 0; background: #fff; border: 1px solid var(--el-border-color-light); border-radius: 4px; }
.list-tools { flex: none; padding: 8px; border-bottom: 1px solid var(--el-border-color-lighter); display: flex; flex-direction: column; gap: 8px; }
.attention-toggle { margin: 0 4px; }
.list { flex: 1; min-height: 0; overflow-y: auto; }
.list-item { padding: 8px 10px; border-bottom: 1px solid var(--el-border-color-lighter); cursor: pointer; }
.list-item:hover { background: #f5f7fa; }
.list-item.active { background: var(--el-color-primary-light-9); box-shadow: inset 3px 0 0 var(--el-color-primary); }
.list-item-head { display: flex; justify-content: space-between; align-items: center; }
.list-item-flags { display: flex; gap: 4px; margin-top: 2px; }
.list-item-text { margin: 4px 0 0; color: #606266; font-size: 12px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.list-empty { padding: 16px; }
.compare { flex: 1; min-width: 0; min-height: 0; background: #fff; border: 1px solid var(--el-border-color-light); border-radius: 4px; display: flex; flex-direction: column; }
.compare-head { flex: none; display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--el-border-color-light); flex-wrap: wrap; gap: 8px; }
.code { font-size: 16px; }
.blocker { flex: none; border-radius: 0; }
.compare-body { flex: 1; min-height: 0; display: flex; align-items: stretch; }
.source-pane, .form-pane { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.source-pane { border-right: 1px solid var(--el-border-color-light); }
.pane-title { flex: none; padding: 8px 12px; font-size: 12px; color: #909399; background: #fafafa; border-bottom: 1px solid var(--el-border-color-lighter); }
.source-lines { flex: 1; min-height: 0; overflow-y: auto; }
.source-line { display: flex; gap: 8px; padding: 4px 12px; border-bottom: 1px dashed var(--el-border-color-lighter); }
.line-no { flex: none; width: 24px; text-align: right; color: #c0c4cc; font-size: 11px; font-family: Consolas, monospace; }
.form-stage { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.busy-mask {
  position: absolute; inset: 0; z-index: 5; display: flex; align-items: center; justify-content: center;
  background: rgba(255, 255, 255, 0.6); color: var(--el-color-primary); font-size: 13px;
}
.form-fields { flex: 1; min-height: 0; display: flex; flex-direction: column; margin: 0; padding: 0; border: 0; min-width: 0; }
.form-scroll { flex: 1; min-height: 0; overflow-y: auto; }
.form-body { padding: 12px; }
.field { margin-bottom: 14px; }
.field label { display: block; font-size: 12px; color: #909399; margin-bottom: 4px; }
.row-list { display: flex; align-items: flex-start; gap: 6px; margin-bottom: 6px; }
.box { color: #606266; line-height: 32px; }
.residual-pane { padding: 0 12px 12px; }
.residual { padding: 8px 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.residual-text { margin-bottom: 6px; }
.residual-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.residual-done { font-size: 13px; }
.parsed-pane { padding: 0 12px; }
.actions { flex: none; display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--el-border-color-light); background: #fff; }
.loading { min-height: 400px; }
</style>
