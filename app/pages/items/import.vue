<script setup lang="ts">
// 受控导入 + 解析预览（T2）：三步条第①②步；第③步人工校核与发布入库为后续步骤
// 基线 = 原型「标准导入」页；按规格修正：仅收 .docx、.doc 明确拒绝、导入方式只留新版本导入
interface Stats { provisionCount: number; fillRate: number; residualCount: number; annexCount: number; withMa: number }
interface Subsection { code: string; title: string; count: number }
interface Batch {
  id: number; fileName: string; fileHash: string; versionCode: string
  importer: string; importTime: string; status: string; uploadPath: string
}
interface Detail { batch: Batch; archiveExists: boolean; stats: Stats; subsections: Subsection[] }
interface ItemRow { id: number; code: string; confidence: string; reviewStatus: string; provision: any }

/**
 * 条款标记代码的中文括注。出处：GM / MA / SMS 取自需求说明书术语表；
 * ► 取自分册原文（「在 ISM 其他专业重复出现的条款」）。没有权威定义的代码原样显示，不作解释。
 */
const MARKER_ZH: Record<string, string> = {
  '[MA]': '成熟度评估',
  '(GM)': '指导材料',
  '[SMS]': '安全管理体系',
  '►': '跨专业重复',
}
const markerLabel = (m: string) => (MARKER_ZH[m] ? `${m}（${MARKER_ZH[m]}）` : m)

const confidenceTag = (c: string) =>
  c === 'ok' ? { type: 'success' as const, label: '正常' }
  : c === 'residual' ? { type: 'warning' as const, label: '有残余' }
  : c === 'structural' ? { type: 'danger' as const, label: '结构异常' }
  : { type: 'danger' as const, label: '必填缺失' }

const step = ref(1)
const uploading = ref(false)
const batchId = ref<number | null>(null)
const detail = ref<Detail | null>(null)
const subsectionFilter = ref('')
const items = ref<{ total: number; items: ItemRow[] }>({ total: 0, items: [] })
const page = ref(1)
const drawer = ref<ItemRow | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

async function loadItems() {
  if (!batchId.value) return
  const q = new URLSearchParams({ page: String(page.value), size: '10' })
  if (subsectionFilter.value) q.set('subsection', subsectionFilter.value)
  items.value = await $fetch(`/api/import/batches/${batchId.value}/items?${q}`)
}

/** 服务端拒绝理由在响应体里；状态行短语可能为空，只作兜底 */
const rejectReason = (err: any): string =>
  err?.data?.message || err?.data?.statusMessage || err?.statusMessage || '导入失败，请稍后重试'

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    const res = await $fetch<any>('/api/import/upload', { method: 'POST', body: fd })
    if (res.status === 'duplicate') {
      ElMessage.warning(`该文件已导入过（批次 ${res.existing.id}），不会重复建批。已为你打开该批次。`)
      batchId.value = res.existing.id
    } else {
      batchId.value = res.batchId
      ElMessage.success(`解析完成：${res.stats.provisionCount} 条条款`)
    }
    detail.value = await $fetch(`/api/import/batches/${batchId.value}`)
    subsectionFilter.value = ''
    page.value = 1
    step.value = 2
    await loadItems()
  } catch (err: any) {
    ElMessage.error(rejectReason(err))
  } finally {
    uploading.value = false
    input.value = '' // 允许再次选择同一个文件
  }
}

watch([subsectionFilter, page], loadItems)

/** 回到第①步重新选择文件（对齐原型「上一步」）；已建的批次与逐条结果保留在库里 */
function backToUpload() {
  step.value = 1
  batchId.value = null
  detail.value = null
  items.value = { total: 0, items: [] }
  subsectionFilter.value = ''
  page.value = 1
  drawer.value = null
}

const fmtRate = (r: number) => `${(r * 100).toFixed(0)}%`
const fmtTime = (t: string) => t.slice(0, 19).replace('T', ' ')
const natureLabel = (n: string | null) => (n === 'S' ? '强制（shall）' : n === 'RP' ? '建议（should）' : '未判定')
const criterionCount = (m: any) => m?.tiers?.reduce((s: number, t: any) => s + t.items.length, 0) ?? 0
</script>

<template>
  <div>
    <h2>标准导入</h2>
    <!-- 组件的当前步索引从 0 起算；step 为 1 起算的步号 -->
    <el-steps :active="step - 1" finish-status="success" class="steps">
      <el-step title="① 受控导入" description="上传 Word 分册（.docx）" />
      <el-step title="② 解析预览" description="四数字与逐条核对" />
      <el-step title="③ 确认入库" description="人工校核后发布" />
    </el-steps>

    <div v-if="step === 1">
      <div class="form-row">
        <div class="field"><label>目标标准版本</label><el-input model-value="ISM（IOSA 标准手册）Ed 18 Rev 1" readonly /></div>
        <div class="field"><label>导入方式</label><el-input model-value="新版本导入" readonly /></div>
      </div>
      <div class="upload-zone" :class="{ busy: uploading }" @click="fileInput?.click()">
        <p><strong>{{ uploading ? '正在解析…' : '点击选择标准分册文件' }}</strong></p>
        <p class="muted">
          仅支持 .docx（Office 开放 XML 格式）。.doc（Word 97-2003 二进制）格式请先在 Word 中另存为 .docx 再上传；
          PDF（便携文档格式）用于发布阶段的交叉校验，不在此时导入。
        </p>
        <input ref="fileInput" type="file" accept=".docx" hidden @change="onFile" />
      </div>
    </div>

    <div v-else-if="detail">
      <el-row :gutter="12" class="stat-cards">
        <el-col :span="5"><el-card><b>{{ detail.stats.provisionCount }}</b><p>条款数</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ fmtRate(detail.stats.fillRate) }}</b><p>字段完整率</p></el-card></el-col>
        <el-col :span="5"><el-card><b :class="{ warn: detail.stats.residualCount > 0 }">{{ detail.stats.residualCount }}</b><p>未识别残余</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ detail.stats.annexCount }}</b><p>附件线索</p></el-card></el-col>
        <el-col :span="4"><el-card><b>{{ detail.stats.withMa }}</b><p>带 [MA]（成熟度评估）</p></el-card></el-col>
      </el-row>

      <p class="muted batch-line">
        批次 {{ detail.batch.id }} · {{ detail.batch.fileName }} · 导入人 {{ detail.batch.importer }} · {{ fmtTime(detail.batch.importTime) }}
        · 文件散列 {{ detail.batch.fileHash.slice(0, 12) }}…
        <el-button size="small" link type="primary" @click="backToUpload">返回上一步，重新选择文件</el-button>
      </p>
      <el-alert v-if="!detail.archiveExists" type="error" :closable="false" class="archive-alert"
        title="该批次的原件存档缺失：记录中没有存档路径，或存档文件已不在。引用原件前请重新导入。" />
      <p v-else class="muted archive-ok">原件存档在位。</p>

      <div class="toolbar">
        <el-select v-model="subsectionFilter" placeholder="全部子部分" clearable style="width: 360px" @change="page = 1">
          <el-option v-for="s in detail.subsections" :key="s.code" :value="s.code"
            :label="`${s.title}（${s.count} 条）`" />
        </el-select>
        <span class="muted">当前显示 {{ items.total }} 条，共 {{ detail.subsections.length }} 个子部分</span>
      </div>

      <el-table :data="items.items" border @row-click="(r: ItemRow) => (drawer = r)">
        <el-table-column prop="code" label="条款编号" width="130" />
        <el-table-column label="标准要求（英文原文）">
          <template #default="{ row }">{{ row.provision.text?.slice(0, 120) }}…</template>
        </el-table-column>
        <el-table-column label="性质" width="120">
          <template #default="{ row }">
            <el-tag size="small" :type="row.provision.nature === 'S' ? 'danger' : 'info'">
              {{ row.provision.nature === 'S' ? '强制' : '建议' }}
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
      </el-table>
      <el-pagination v-model:current-page="page" :page-size="10" :total="items.total" layout="prev, pager, next" class="pager" />

      <el-drawer v-model="drawer" :title="drawer?.code" size="52%">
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
            <p class="muted">本条款不适用成熟度评估（无 [MA] 标记）。</p>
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
.steps { margin-bottom: 24px; }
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
.sub-label { margin: 6px 0 2px; font-size: 12px; color: #606266; }
.tier { margin-bottom: 12px; }
.residual { margin-bottom: 6px; }
</style>
