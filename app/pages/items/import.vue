<script setup lang="ts">
// 受控导入 + 解析预览（T2）+ 发布入库（T4）：流程第①②④步；第③步人工校核在校核工作台
// 基线 = 原型「标准导入」页；按规格修正：仅收 .docx、.doc 明确拒绝、导入方式只留新版本导入
import type { BatchDetail, BatchItemRow } from '~~/server/utils/import-service'
import type { DiffReport, PublishOutcome, PublishPreview, PublishSummary } from '~~/server/utils/publish-service'
import type { PdfCheckReport } from '~~/server/utils/pdf-check-service'
import { confidenceTag, fmtTime, markerLabel, natureLabel, natureTag, reviewStatusTag } from '~/utils/standard-labels'
import { errorReason } from '~/utils/error-reason'

const route = useRoute()
useHead({ title: '标准导入' })
/** 批次原件下载的按人授权（M1（里程碑 1）工单 02）：两页共用一份，见 app/composables/archive-download-permission.ts */
const { canDownloadArchive, hint: archiveHint } = useArchiveDownloadPermission()
/** 标准导入写操作的按人授权（M1（里程碑 1）工单 03）：上传、发布、交叉校验的入口只对有权限的人显示，见 app/composables/standard-import-permission.ts */
const { canImportStandard, hint: importHint } = useStandardImportPermission()
const step = ref<1 | 2 | 4>(1)
const uploading = ref(false)
const batchId = ref<number | null>(null)
const detail = ref<BatchDetail | null>(null)
const subsectionFilter = ref('')
const items = ref<{ total: number; items: BatchItemRow[] }>({ total: 0, items: [] })
const page = ref(1)
const drawerOpen = ref(false) // 抽屉组件的开关只接受布尔值；当前查看的条款另存
const drawer = ref<BatchItemRow | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

// —— 第④步发布入库（T4）——
const pub = ref<PublishPreview | null>(null)
const pubBusy = ref(false)
const residualAck = ref(false) // 「已知悉未识别残余（N 条）」：有残余时必勾（D4）
const collision = ref<DiffReport | null>(null) // 发布被唯一键拦截时给出的差异报告
const diffView = ref<DiffReport | null>(null) // 已发布批次手动打开的差异报告
const summary = ref<PublishSummary | null>(null) // 本次发布成功的结果摘要
const chapterOpen = ref(false) // 章节级表清单的展开状态
const pdfChecking = ref(false)
const pdfReport = ref<PdfCheckReport | null>(null)
const pdfInput = ref<HTMLInputElement | null>(null)
/** 展示中的差异报告：发布拦截的或手动打开的，渲染同一段模板 */
const shownDiff = computed(() => collision.value ?? diffView.value)

async function loadItems() {
  if (!batchId.value) return
  const query = new URLSearchParams({ page: String(page.value), size: '10' })
  if (subsectionFilter.value) query.set('subsection', subsectionFilter.value)
  const url: string = `/api/import/batches/${batchId.value}/items?${query}`
  items.value = await $fetch<{ total: number; items: BatchItemRow[] }>(url)
}

/** 服务端把拒绝理由放在响应体里；状态行短语可能为空，只作兜底 */
const reason = (err: unknown) => errorReason(err, '导入失败，请稍后重试')

/** 打开一个批次的解析预览（第②步）；target=4 时直接进第④步发布入库 */
async function openBatch(id: number, target: 2 | 4 = 2) {
  const detailUrl: string = `/api/import/batches/${id}`
  detail.value = await $fetch<BatchDetail>(detailUrl)
  batchId.value = id
  subsectionFilter.value = ''
  page.value = 1
  step.value = target
  resetPublish()
  await loadItems()
  if (target === 4) await loadPublish()
}

// —— 第④步（T4）——
function resetPublish() {
  pub.value = null
  residualAck.value = false
  collision.value = null
  diffView.value = null
  summary.value = null
  pdfReport.value = null
}

async function loadPublish() {
  if (!batchId.value) return
  const url: string = `/api/import/batches/${batchId.value}/publish`
  pub.value = await $fetch<PublishPreview>(url)
}

async function goPublish() {
  step.value = 4
  await loadPublish()
}

/** 发布。被唯一键拦截时服务端返回差异报告（不写任何数据）；overwrite=true 表示人工已看过差异、授权覆盖 */
async function doPublish(overwrite = false) {
  if (!batchId.value || !pub.value) return
  pubBusy.value = true
  try {
    const url: string = `/api/import/batches/${batchId.value}/publish`
    const res = await $fetch<PublishOutcome>(url, {
      method: 'POST',
      body: { residualAcknowledged: pub.value.residualRows > 0 ? residualAck.value : undefined, overwrite },
    })
    if (res.status === 'collision') {
      collision.value = res.diff ?? null
      ElMessage.warning('与现行标准存在重叠，发布已拦截且没有写入任何数据。请核对差异报告后选择')
    } else {
      summary.value = res.summary ?? null
      collision.value = null
      await loadPublish()
      ElMessage.success(`发布完成：${res.summary?.itemsPublished} 条条款入库，已按子部分汇总分组；标准检查单到「标准检查单」页生成`)
    }
  } catch (err) {
    ElMessage.error(reason(err))
  } finally {
    pubBusy.value = false
  }
}

/** 覆盖发布：必须先看过差异报告，再二次确认（绝不静默覆盖现行标准） */
async function overwritePublish() {
  const d = collision.value
  if (!d) return
  try {
    await ElMessageBox.confirm(
      `将按差异报告更新现行标准中的 ${d.conflicts} 条重叠条款，新增 ${d.added.length} 条一并入库。现行条款内容将随之变化，确定覆盖？`,
      '覆盖发布', { confirmButtonText: '确认覆盖', cancelButtonText: '取消', type: 'warning' },
    )
  } catch { return }
  await doPublish(true)
}

/** 打开已发布批次与现行标准的差异报告（重复导入同一文件的核对路径） */
async function viewDiff() {
  if (!batchId.value) return
  const url: string = `/api/import/batches/${batchId.value}/diff`
  diffView.value = await $fetch<DiffReport>(url)
  collision.value = null
}

/** PDF（便携文档格式）交叉校验：抽全文条款号与库内已发布条款比对（漏条款验证器） */
async function onPdfFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  if (!files.length || !batchId.value) return
  pdfChecking.value = true
  try {
    const fd = new FormData()
    for (const f of files) fd.append('files', f, f.name)
    const url: string = `/api/standard/pdf-check?version=${encodeURIComponent(pub.value?.batch.versionCode ?? 'Ed18R1')}`
    pdfReport.value = await $fetch<PdfCheckReport>(url, { method: 'POST', body: fd })
  } catch (err) {
    ElMessage.error(reason(err))
  } finally {
    pdfChecking.value = false
    input.value = '' // 允许再次选择同一批文件
  }
}

/** 差异字段里的长文本截断显示（完整值见 title 悬停） */
const brief = (s: string | null, n = 80) => (s && s.length > n ? `${s.slice(0, n)}…` : (s ?? '（空）'))

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await $fetch<{ status: 'created' | 'duplicate'; batchId?: number; stats: BatchDetail['stats']; existing?: { id: number } }>(
      '/api/import/upload', { method: 'POST', body: fd })
    if (res.status === 'duplicate' && res.existing) {
      ElMessage.warning(`该文件已导入过（批次 ${res.existing.id}），不会重复建批。已为你打开该批次。`)
      await openBatch(res.existing.id)
    } else if (res.batchId !== undefined) {
      await openBatch(res.batchId)
      ElMessage.success(`解析完成：${res.stats.provisionCount} 条条款`)
    }
  } catch (err) {
    ElMessage.error(reason(err))
  } finally {
    uploading.value = false
    input.value = '' // 允许再次选择同一个文件
  }
}

// 从校核工作台返回时带批次号，直接打开该批次的预览；带 step=publish 时进第④步发布入库
onMounted(async () => {
  const id = Number(route.query.batch)
  if (!Number.isInteger(id) || id <= 0) return
  const target = route.query.step === 'publish' ? 4 : 2
  try {
    await openBatch(id, target)
  } catch (err) {
    ElMessage.error(reason(err))
  }
})

watch([subsectionFilter, page], loadItems)

/** 回到第①步重新选择文件（对齐原型「上一步」）；已建的批次与逐条结果保留在库里 */
function backToUpload() {
  step.value = 1
  batchId.value = null
  detail.value = null
  items.value = { total: 0, items: [] }
  subsectionFilter.value = ''
  page.value = 1
  drawerOpen.value = false
  drawer.value = null
  resetPublish()
}

const fmtRate = (r: number) => `${(r * 100).toFixed(0)}%`
const criterionCount = (m: BatchItemRow['provision']['maturity']) =>
  m?.tiers.reduce((s, t) => s + t.items.length, 0) ?? 0
</script>

<template>
  <div>
    <h2>标准导入</h2>
    <ImportSteps :step="step" />

    <!-- M1（里程碑 1）工单 03：没有标准导入写权限的人仍可进本页看批次与条款（只读接口只要登录），页面顶部说明一句；受控按钮按权限显示 -->
    <el-alert v-if="!canImportStandard" type="info" :closable="false" class="import-perm-hint" :title="importHint" />

    <div v-if="step === 1">
      <div class="form-row">
        <div class="field"><label>目标标准版本</label><el-input model-value="ISM（IOSA 标准手册）Ed 18 Rev 1" readonly /></div>
        <div class="field"><label>导入方式</label><el-input model-value="新版本导入" readonly /></div>
      </div>
      <div v-if="canImportStandard" class="upload-zone" :class="{ busy: uploading }" @click="fileInput?.click()">
        <p><strong>{{ uploading ? '正在解析…' : '点击选择标准分册文件' }}</strong></p>
        <p class="muted">
          仅支持 .docx（Office 开放 XML（可扩展标记语言）格式）。.doc（Word 97-2003 二进制）格式请先在 Word（微软文字处理格式）中另存为 .docx 再上传；
          PDF（便携文档格式）用于发布阶段的交叉校验，不在此时导入。
        </p>
        <input ref="fileInput" type="file" accept=".docx" hidden @change="onFile" />
      </div>
    </div>

    <!-- 第④步：发布入库（T4）。必须放在第②步分支之前，否则会被 detail 分支先命中 -->
    <div v-else-if="step === 4">
      <p v-if="!pub" class="muted">正在加载发布信息…</p>
      <template v-else>
        <p class="muted batch-line">
          批次 {{ pub.batch.id }} · {{ pub.batch.fileName }} · {{ pub.batch.versionCode }} · 导入人 {{ pub.batch.importer }} · {{ fmtTime(pub.batch.importTime) }}
          <el-tag :type="pub.batch.status === 'published' ? 'success' : 'info'" size="small" class="gap">
            {{ pub.batch.status === 'published' ? '已发布' : '已解析，待发布' }}
          </el-tag>
          <el-button size="small" link type="primary" @click="step = 2">返回解析预览</el-button>
        </p>

        <!-- 本次发布成功的结果摘要 -->
        <el-card v-if="summary" shadow="never" class="pub-block">
          <template #header><b>发布完成{{ pub.batch.publishTime ? `（${fmtTime(pub.batch.publishTime)}）` : '' }}</b></template>
          <p>
            条款 <b>{{ summary.itemsPublished }}</b> 条入库（覆盖更新 {{ summary.overwritten }} 条）；
            成熟度判据 <b>{{ summary.criteriaRows }}</b> 行（{{ summary.criteriaItems }} 条条款带 [MA]（成熟度评估））；子部分 {{ summary.subsections }} 个。
          </p>
          <p class="sub-label">按子部分汇总分组（共 {{ summary.checklistGroups.length }} 组；发布只汇总分组，受控的标准检查单到「标准检查单」页生成）</p>
          <el-table :data="summary.checklistGroups" border size="small" class="groups" max-height="320">
            <el-table-column prop="code" label="子部分" width="100" />
            <el-table-column prop="title" label="标题" />
            <el-table-column prop="count" label="条款数" width="90" />
          </el-table>
          <p class="muted">发布结果可在侧栏「事项清单」页查询；受控的标准检查单到「标准检查单」页生成。</p>
        </el-card>

        <!-- 已发布批次（重开页面）的发布信息 -->
        <el-alert v-else-if="pub.batch.status === 'published'" type="success" :closable="false" class="pub-block"
          :title="`该批次已于 ${pub.batch.publishTime ? fmtTime(pub.batch.publishTime) : '时间未知'} 发布入库（共 ${pub.totalItems} 条条款）。可核对差异或做 PDF（便携文档格式）交叉校验。`" />

        <!-- 不能发布的阻塞原因 -->
        <el-alert v-else-if="!pub.ready" type="warning" :closable="false" class="pub-block"
          title="暂时不能发布" :description="`${pub.blockers.join('；')}。请完成人工校核后再来发布。`" />

        <!-- 发布表单 -->
        <el-card v-else shadow="never" class="pub-block">
          <template #header><b>发布入库（事务写入：条款、判据、子部分、批次状态，全成或全回滚）</b></template>
          <p>将入库 <b>{{ pub.totalItems }}</b> 条条款到 {{ pub.batch.versionCode }}；发布只按专业与子部分汇总分组，标准检查单到「标准检查单」页生成。</p>
          <p class="muted">
            未识别残余 {{ pub.residualRows }} 行，均已人工处置：补录 {{ pub.residualAbsorbed }} 行、忽略 {{ pub.residualIgnored }} 行（处置记录随批次留痕）。
          </p>
          <el-alert v-if="pub.collisionCount" type="warning" :closable="false" class="residual"
            :title="`现行标准中已有 ${pub.collisionCount} 条同编号条款（${pub.batch.versionCode}）：发布会先被拦截并出差异报告，由人工决定是否覆盖，绝不静默覆盖`" />
          <el-checkbox v-if="canImportStandard && pub.residualRows > 0" v-model="residualAck" class="ack">
            已知悉未识别残余（{{ pub.residualRows }} 条）——残余行已逐条人工处置，随本批次一并入库留痕
          </el-checkbox>
          <p v-else-if="pub.residualRows > 0" class="muted">{{ importHint }}</p>
          <p v-else class="muted">本批次没有未识别残余，无需勾选。</p>
          <div class="next-step">
            <el-button v-if="canImportStandard" type="primary" :loading="pubBusy" :disabled="pub.residualRows > 0 && !residualAck" @click="doPublish(false)">
              发布入库
            </el-button>
            <span v-if="canImportStandard && pub.residualRows > 0 && !residualAck" class="muted">请先勾选「已知悉未识别残余」（D4），勾选后才能发布。</span>
          </div>
        </el-card>

        <!-- 差异报告：发布被唯一键拦截时给出，或已发布批次手动打开 -->
        <el-card v-if="shownDiff" shadow="never" class="pub-block">
          <template #header>
            <b>差异报告：批次当前值 ↔ {{ shownDiff.versionCode }} 现行条款（{{ shownDiff.disciplineCode }}）</b>
          </template>
          <p class="muted">
            与现行重叠 {{ shownDiff.conflicts }} 条；批次新增 {{ shownDiff.added.length }} 条；
            现行独有（不在本批次）{{ shownDiff.removed.length }} 条；内容一致 {{ shownDiff.unchanged }} 条。
          </p>
          <template v-if="shownDiff.added.length">
            <p class="sub-label">批次新增（{{ shownDiff.added.length }} 条）</p>
            <div class="code-list">
              <el-tag v-for="c in shownDiff.added" :key="c" size="small" type="success" class="code-tag">{{ c }}</el-tag>
            </div>
          </template>
          <template v-if="shownDiff.removed.length">
            <p class="sub-label">现行独有（{{ shownDiff.removed.length }} 条，如实呈现；覆盖发布不删除现行条款）</p>
            <div class="code-list">
              <el-tag v-for="c in shownDiff.removed" :key="c" size="small" type="info" class="code-tag">{{ c }}</el-tag>
            </div>
          </template>
          <template v-if="shownDiff.revised.length">
            <p class="sub-label">内容修订对照（{{ shownDiff.revised.length }} 条）</p>
            <div v-for="r in shownDiff.revised" :key="r.code" class="revised">
              <b>{{ r.code }}</b>
              <el-tag v-if="r.criteriaChanged" size="small" type="warning" class="gap">成熟度判据有变化</el-tag>
              <div v-for="(c, i) in r.changed" :key="i" class="field-change">
                <span class="muted">{{ c.label }}：</span>
                <span class="old" :title="c.old ?? ''">{{ brief(c.old) }}</span>
                <span class="arrow">→</span>
                <span class="new" :title="c.new ?? ''">{{ brief(c.new) }}</span>
              </div>
              <p v-if="!r.changed.length && r.criteriaChanged" class="muted">字段内容一致，判据集有变化。</p>
            </div>
          </template>
          <p v-if="!shownDiff.added.length && !shownDiff.removed.length && !shownDiff.revised.length" class="muted">
            两边清单与内容一致，没有差异（{{ shownDiff.unchanged }} 条）。
          </p>
          <div v-if="collision" class="next-step">
            <el-button v-if="canImportStandard" type="warning" :loading="pubBusy" @click="overwritePublish">
              确认覆盖发布（重叠 {{ shownDiff.conflicts }} 条）
            </el-button>
            <el-button @click="collision = null">取消，不发布</el-button>
            <span class="muted">覆盖 = 更新重叠条款并新增缺失条款；不删除现行独有条款。</span>
          </div>
          <div v-else-if="diffView" class="next-step">
            <el-button @click="diffView = null">收起差异报告</el-button>
          </div>
        </el-card>

        <!-- 已发布批次：重复导入比对入口 -->
        <el-card v-if="pub.batch.status === 'published' && !shownDiff" shadow="never" class="pub-block">
          <template #header><b>重复导入比对（ITEM-07/08）</b></template>
          <p class="muted">
            重新上传同一文件会被文件散列查重拦下并打开原批次，不会重复建批；要看它与现行标准（含其他批次发布的内容）的差异，用下面的报告。现行标准绝不因此被静默覆盖。
          </p>
          <el-button @click="viewDiff">查看与现行标准的差异报告</el-button>
        </el-card>

        <!-- PDF（便携文档格式）交叉校验：发布后的漏条款验证 -->
        <el-card v-if="pub.batch.status === 'published'" shadow="never" class="pub-block">
          <template #header><b>PDF（便携文档格式）交叉校验（漏条款验证器）</b></template>
          <p class="muted">
            上传同版本 ISM（IOSA 标准手册）的 PDF（便携文档格式），可多选（如 Ed17 主册 + 成熟度评估册），抽取全文条款号清单与库内已发布条款比对。
            版本内容差异与正文交叉引用会进入清单，报告如实呈现、供人工核对，不做「缺了即漏」的自动判定。
          </p>
          <div class="next-step">
            <el-button v-if="canImportStandard" :loading="pdfChecking" @click="pdfInput?.click()">选择 PDF（便携文档格式）文件</el-button>
            <span v-if="pdfChecking" class="muted">正在抽取（700 页主册约需 20 秒）…</span>
            <input ref="pdfInput" type="file" accept=".pdf" multiple hidden @change="onPdfFiles" />
          </div>
          <template v-if="pdfReport">
            <p>
              抽取 <b>{{ pdfReport.pdfCodeCount }}</b> 个编号（{{ pdfReport.files.map((f) => `${f.fileName}：${f.codeCount} 个 / ${f.pages} 页`).join('；') }}）
              ↔ 库内 {{ pdfReport.versionCode }} 现行 <b>{{ pdfReport.libraryCodeCount }}</b> 条，一致 {{ pdfReport.matched }} 条。
            </p>
            <p class="sub-label">库里有、PDF（便携文档格式）清单里没有——漏条款候选（{{ pdfReport.missingInPdf.length }} 条）</p>
            <div class="code-list">
              <el-tag v-for="c in pdfReport.missingInPdf" :key="c" size="small" type="danger" class="code-tag">{{ c }}</el-tag>
              <span v-if="!pdfReport.missingInPdf.length" class="muted">无——库内条款在 PDF（便携文档格式）清单里都能找到。</span>
            </div>
            <p class="sub-label">PDF（便携文档格式）里有、库里没有（{{ pdfReport.missingInLibrary.length }} 条）——版本差异或正文交叉引用</p>
            <div class="code-list">
              <el-tag v-for="c in pdfReport.missingInLibrary" :key="c" size="small" type="info" class="code-tag">{{ c }}</el-tag>
            </div>
          </template>
        </el-card>
      </template>
    </div>

    <div v-else-if="detail">
      <el-row :gutter="12" class="stat-cards">
        <el-col :span="5"><el-card><b>{{ detail.stats.provisionCount }}</b><p>条款数</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ fmtRate(detail.stats.fillRate) }}</b><p>字段完整率</p></el-card></el-col>
        <el-col :span="5"><el-card><b :class="{ warn: detail.stats.residualCount > 0 }">{{ detail.stats.residualCount }}</b><p>未识别残余</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ detail.stats.annexCount }}</b><p>附件线索</p></el-card></el-col>
        <el-col :span="4"><el-card><b>{{ detail.stats.withMa }}</b><p>带 [MA]（成熟度评估）</p></el-card></el-col>
      </el-row>

      <!-- 格内嵌表与章节级表（需求 ITEM-06：表格不得无提示丢失）。带表号的章节级表集中排在分册末尾，不标所在子部分（会误标成最后一个子部分）。嵌表已写进所在条款的正文或指导材料；
           章节级表不是条款、不入条款库，原文随批次保存，条款详情按「Table x.y」引用展示 -->
      <el-alert v-if="(detail.stats.embeddedTables ?? 0) > 0 || detail.chapterTables.length" type="info" :closable="false" class="table-note">
        <template #title>
          本分册条款格内嵌表 {{ detail.stats.embeddedTables ?? 0 }} 张（已按原位置写入正文或指导材料）；
          章节级表 {{ detail.chapterTables.length }} 张（不是条款、不入条款库，原文随批次保存，条款详情里按表号引用展示）。
          <el-button v-if="detail.chapterTables.length" link type="primary" size="small" @click="chapterOpen = !chapterOpen">
            {{ chapterOpen ? '收起章节级表' : '查看章节级表' }}
          </el-button>
        </template>
      </el-alert>
      <el-collapse v-if="chapterOpen" class="chapter-tables">
        <el-collapse-item v-for="(t, i) in detail.chapterTables" :key="i" :name="i"
          :title="`${t.subsection && !/^Tables? \d/.test(t.title) ? `${t.subsection.split(' ')[0]} · ` : ''}${t.title.length > 80 ? `${t.title.slice(0, 80)}…` : t.title}`">
          <StandardText :text="t.lines.join('\n')" />
        </el-collapse-item>
      </el-collapse>

      <p class="muted batch-line">
        批次 {{ detail.batch.id }} · {{ detail.batch.fileName }} · 导入人 {{ detail.batch.importer }} · {{ fmtTime(detail.batch.importTime) }}
        · 文件散列 {{ detail.batch.fileHash.slice(0, 12) }}…
        <el-button size="small" link type="primary" @click="backToUpload">返回上一步，重新选择文件</el-button>
      </p>
      <div class="next-step">
        <el-button type="primary" @click="navigateTo({ path: '/items/import-review', query: { batch: detail.batch.id } })">
          进入人工校核
        </el-button>
        <el-button @click="goPublish">发布入库 / 差异核对</el-button>
        <span class="muted">下一步：逐条对照原文修正、处置未识别残余并确认，然后才能发布入库。已发布的批次可在「发布入库 / 差异核对」里核对差异。</span>
      </div>
      <el-alert v-if="!detail.archiveExists" type="error" :closable="false" class="archive-alert"
        title="该批次的原件存档缺失：记录中没有存档路径，或存档文件已不在。引用原件前请重新导入。" />
      <p v-else class="muted archive-ok">
        原件存档在位。
        <!-- M1（里程碑 1）工单 02：下载按人授权——链接只对持有「下载标准导入批次原件」权限的人显示，没有权限的看到一句说明 -->
        <a v-if="canDownloadArchive" :href="`/api/import/batches/${detail.batch.id}/archive`" download>下载批次原件</a>
        <span v-else>{{ archiveHint }}</span>
      </p>

      <div class="toolbar">
        <el-select v-model="subsectionFilter" placeholder="全部子部分" clearable style="width: 360px" @change="page = 1">
          <el-option v-for="s in detail.subsections" :key="s.code" :value="s.code"
            :label="`${s.title}（${s.count} 条）`" />
        </el-select>
        <span class="muted">当前显示 {{ items.total }} 条，共 {{ detail.subsections.length }} 个子部分</span>
      </div>

      <el-table :data="items.items" border @row-click="(r: BatchItemRow) => { drawer = r; drawerOpen = true }">
        <el-table-column prop="code" label="条款编号" width="130" />
        <el-table-column label="标准要求（英文原文）">
          <template #default="{ row }">{{ row.provision.text?.slice(0, 120) }}…</template>
        </el-table-column>
        <el-table-column label="性质" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="natureTag(row.provision.nature).type">
              {{ natureTag(row.provision.nature).label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="条款标记" width="300">
          <template #default="{ row }">{{ row.provision.markers.map(markerLabel).join('　') || '—' }}</template>
        </el-table-column>
        <el-table-column label="置信" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="confidenceTag(row.confidence).type">{{ confidenceTag(row.confidence).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="校核" width="90">
          <template #default="{ row }">
            <el-tag size="small" effect="plain" :type="reviewStatusTag(row.reviewStatus).type">{{ reviewStatusTag(row.reviewStatus).label }}</el-tag>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-model:current-page="page" :page-size="10" :total="items.total" layout="prev, pager, next" class="pager" />

      <el-drawer v-model="drawerOpen" :title="drawer?.code" size="52%">
        <template v-if="drawer">
          <el-descriptions :column="1" border size="small" class="desc">
            <el-descriptions-item label="子部分">{{ drawer.provision.subsection }}</el-descriptions-item>
            <el-descriptions-item label="性质">{{ natureLabel(drawer.provision.nature) }}</el-descriptions-item>
            <el-descriptions-item label="条款标记">{{ drawer.provision.markers.map(markerLabel).join('　') || '无' }}</el-descriptions-item>
            <el-descriptions-item label="置信标记">{{ confidenceTag(drawer.confidence).label }}</el-descriptions-item>
          </el-descriptions>

          <h4>标准要求（英文原文）</h4>
          <p class="en">{{ drawer.provision.text }}</p>

          <h4>审计行动（{{ drawer.provision.actions.length }} 项）</h4>
          <ul v-if="drawer.provision.actions.length">
            <li v-for="(a, i) in drawer.provision.actions" :key="i" class="en">{{ a }}</li>
          </ul>
          <p v-else class="muted">无</p>

          <h4>指导材料</h4>
          <p v-if="drawer.provision.guidance" class="en pre">{{ drawer.provision.guidance }}</p>
          <p v-else class="muted">无</p>

          <template v-if="drawer.provision.maturity">
            <h4>成熟度评估（{{ criterionCount(drawer.provision.maturity) }} 条判据）</h4>
            <p class="sub-label">期望结果</p>
            <p class="en">{{ drawer.provision.maturity.desired || '—' }}</p>
            <p class="sub-label">适用性考虑</p>
            <p class="en">{{ drawer.provision.maturity.suitability || '—' }}</p>
            <div v-for="t in drawer.provision.maturity.tiers" :key="t.level" class="tier">
              <b>{{ t.level }}</b>
              <p v-for="i in t.items" :key="i.seq" class="en"><code>{{ i.seq }}</code> {{ i.text }}</p>
            </div>
          </template>
          <template v-else>
            <h4>成熟度评估</h4>
            <p class="muted">本条款不适用成熟度评估（无 [MA]（成熟度评估）标记）。</p>
          </template>

          <h4>未识别残余（{{ drawer.provision.residuals.length }} 行）</h4>
          <p v-if="!drawer.provision.residuals.length" class="muted">无</p>
          <el-alert v-for="(r, i) in drawer.provision.residuals" :key="i" type="warning" :closable="false" class="residual"
            :title="`${r.where}：${r.line}`" />

          <p class="muted">中文译文：待翻译（本阶段只入库英文原文）。</p>
        </template>
      </el-drawer>
    </div>
  </div>
</template>

<style scoped>
.import-perm-hint { margin-bottom: 12px; }
.next-step { display: flex; align-items: center; gap: 12px; margin: 10px 0 4px; }
.form-row { display: flex; gap: 16px; margin-bottom: 16px; }
.field { flex: 1; max-width: 320px; }
.field label { display: block; font-size: 12px; color: #909399; margin-bottom: 4px; }
.upload-zone { border: 1px dashed var(--el-border-color); border-radius: 6px; padding: 48px; text-align: center; cursor: pointer; }
.upload-zone:hover, .upload-zone.busy { border-color: var(--el-color-primary); background: #f0f7ff; }
.stat-cards { margin: 8px 0; text-align: center; }
.stat-cards b { font-size: 26px; }
.stat-cards b.warn { color: var(--el-color-warning); }
.batch-line { margin: 8px 0; word-break: break-all; }
.archive-alert { margin-bottom: 8px; }
.archive-ok { margin: 0 0 8px; }
.toolbar { display: flex; align-items: center; gap: 12px; margin: 12px 0; }
.pager { margin-top: 12px; justify-content: flex-end; }
.desc { margin-bottom: 16px; }
.muted { color: #909399; font-size: 12px; }
.en { font-size: 13px; line-height: 1.6; }
.pre { white-space: pre-line; }
.table-note { margin: 10px 0 6px; }
.chapter-tables { margin-bottom: 8px; }
.sub-label { margin: 6px 0 2px; font-size: 12px; color: #606266; }
.tier { margin-bottom: 12px; }
.residual { margin-bottom: 6px; }
.pub-block { margin-bottom: 14px; }
.ack { margin: 10px 0; }
.groups { max-width: 720px; }
.gap { margin-left: 6px; }
.code-list { line-height: 2; max-height: 160px; overflow: auto; }
.code-tag { margin: 0 6px 4px 0; }
.revised { margin: 8px 0; padding: 8px 10px; background: #fafafa; border-radius: 4px; }
.field-change { margin: 4px 0 0 12px; font-size: 13px; }
.field-change .old { color: #c0c4cc; text-decoration: line-through; }
.field-change .new { color: #303133; }
.field-change .arrow { margin: 0 6px; color: #909399; }
</style>
