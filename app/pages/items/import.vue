<script setup lang="ts">
// 受控导入 + 解析预览（T2）：三步条第①②步；第③步确认入库在 T4 落地
// 基线=原型 m3 标准导入，按 spec 修正：仅 .docx、D2 拒 .doc、D5 只留新版本导入
interface Stats { provisionCount: number; fillRate: number; residualCount: number; annexCount: number; withMa: number }
interface Subsection { code: string; title: string; count: number }
interface ItemRow { id: number; code: string; confidence: string; reviewStatus: string; provision: any }

const step = ref(1)
const uploading = ref(false)
const batchId = ref<number | null>(null)
const detail = ref<{ batch: any; stats: Stats; subsections: Subsection[] } | null>(null)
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

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('versionCode', 'Ed18R1')
    const res = await $fetch<any>('/api/import/upload', { method: 'POST', body: fd })
    if (res.status === 'duplicate') {
      ElMessage.warning(`该文件已导入过（批次 ${res.existing.id} · ${res.existing.importTime.slice(0, 19)}），不会重复建批。正在打开已有批次…`)
      batchId.value = res.existing.id
    } else {
      batchId.value = res.batchId
      ElMessage.success(`解析完成：${res.stats.provisionCount} 条条款`)
    }
    detail.value = await $fetch(`/api/import/batches/${batchId.value}`)
    step.value = 2
    await loadItems()
  } catch (err: any) {
    ElMessage.error(err?.statusMessage || '导入失败')
  } finally {
    uploading.value = false
    if (fileInput.value) fileInput.value.value = ''
  }
}

watch([subsectionFilter, page], loadItems)

const confidenceTag = (c: string) =>
  c === 'ok' ? { type: 'success', label: '正常' }
  : c === 'residual' ? { type: 'warning', label: '有残余' }
  : { type: 'danger', label: '必填缺失' }

const fmtRate = (r: number) => `${(r * 100).toFixed(0)}%`
</script>

<template>
  <div>
    <h2>标准导入</h2>
    <el-steps :active="step" finish-status="success" class="steps">
      <el-step title="① 受控导入" description="上传 Word 分册（.docx）" />
      <el-step title="② 解析预览" description="四数字与逐条核对" />
      <el-step title="③ 确认入库" description="发布于 T4 落地" />
    </el-steps>

    <div v-if="step === 1">
      <div class="form-row">
        <div class="field"><label>目标标准版本</label><el-input model-value="ISM（IOSA 标准手册）Ed 18 Rev 1" readonly /></div>
        <div class="field"><label>导入方式</label><el-input model-value="新版本导入" readonly /></div>
      </div>
      <div class="upload-zone" :class="{ busy: uploading }" @click="fileInput?.click()">
        <p><strong>{{ uploading ? '正在解析…' : '点击选择标准分册文件' }}</strong></p>
        <p class="muted">仅支持 .docx（Office 开放 XML 格式）；.doc（Word 97-2003 二进制）请先另存为 .docx；PDF（便携文档格式）交叉校验在发布阶段提供</p>
        <input ref="fileInput" type="file" accept=".docx" hidden @change="onFile" />
      </div>
    </div>

    <div v-else-if="detail">
      <el-row :gutter="12" class="stat-cards">
        <el-col :span="5"><el-card><b data-test="stat-count">{{ detail.stats.provisionCount }}</b><p>条款数</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ fmtRate(detail.stats.fillRate) }}</b><p>字段完整率</p></el-card></el-col>
        <el-col :span="5"><el-card><b :class="{ warn: detail.stats.residualCount > 0 }">{{ detail.stats.residualCount }}</b><p>未识别残余</p></el-card></el-col>
        <el-col :span="5"><el-card><b>{{ detail.stats.annexCount }}</b><p>附件线索</p></el-card></el-col>
        <el-col :span="4"><el-card><b>{{ detail.stats.withMa }}</b><p>带 [MA]（成熟度适用）</p></el-card></el-col>
      </el-row>
      <p class="muted">批次 {{ detail.batch.id }} · {{ detail.batch.fileName }} · 导入人 {{ detail.batch.importer }} · {{ detail.batch.importTime.slice(0, 19) }} · SHA-256（安全散列算法）查重通过</p>

      <div class="toolbar">
        <el-select v-model="subsectionFilter" placeholder="全部子部分" clearable style="width: 340px" @change="page = 1">
          <el-option v-for="s in detail.subsections" :key="s.code" :value="s.code"
            :label="`${s.code} ${s.title}（${s.count} 条）`" />
        </el-select>
        <span class="muted">共 {{ items.total }} 条</span>
      </div>

      <el-table :data="items.items" border @row-click="(r: ItemRow) => (drawer = r)">
        <el-table-column prop="code" label="条款编号" width="130" />
        <el-table-column label="标准要求（英文原文）">
          <template #default="{ row }">{{ row.provision.text?.slice(0, 120) }}…</template>
        </el-table-column>
        <el-table-column label="性质" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.provision.nature === 'S' ? 'danger' : 'info'">
              {{ row.provision.nature === 'S' ? '强制' : '建议' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="标记" width="200">
          <template #default="{ row }">{{ row.provision.markers.join(' ') }}</template>
        </el-table-column>
        <el-table-column label="置信" width="100">
          <template #default="{ row }">
            <el-tag size="small" :type="confidenceTag(row.confidence).type">{{ confidenceTag(row.confidence).label }}</el-tag>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination v-model:current-page="page" :page-size="10" :total="items.total" layout="prev, pager, next" class="pager" />
    </div>

    <el-drawer v-model="drawer" :title="drawer?.code" size="50%">
      <template v-if="drawer">
        <h4>标准要求</h4>
        <p class="en">{{ drawer.provision.text }}</p>
        <h4>审计行动</h4>
        <ul><li v-for="(a, i) in drawer.provision.actions" :key="i">{{ a }}</li></ul>
        <h4>指导材料</h4>
        <p class="en pre">{{ drawer.provision.guidance }}</p>
        <template v-if="drawer.provision.maturity">
          <h4>成熟度判据（{{ drawer.provision.maturity.tiers.reduce((s: number, t: any) => s + t.items.length, 0) }} 条）</h4>
          <div v-for="t in drawer.provision.maturity.tiers" :key="t.level" class="tier">
            <b>{{ t.level }}</b>
            <p v-for="i in t.items" :key="i.seq" class="en"><code>{{ i.seq }}</code> {{ i.text }}</p>
          </div>
        </template>
        <h4>未识别残余</h4>
        <p v-if="!drawer.provision.residuals.length" class="muted">无（平账守恒）</p>
        <el-alert v-for="(r, i) in drawer.provision.residuals" :key="i" type="warning" :closable="false"
          :title="`${r.where}：${r.line}`" />
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.steps { margin-bottom: 24px; }
.form-row { display: flex; gap: 16px; margin-bottom: 16px; }
.field label { display: block; font-size: 12px; color: #909399; margin-bottom: 4px; }
.field { flex: 1; max-width: 320px; }
.upload-zone { border: 1px dashed var(--el-border-color); border-radius: 6px; padding: 48px; text-align: center; cursor: pointer; }
.upload-zone:hover, .upload-zone.busy { border-color: var(--el-color-primary); background: #f0f7ff; }
.stat-cards { margin: 8px 0; text-align: center; }
.stat-cards b { font-size: 26px; }
.stat-cards b.warn { color: var(--el-color-warning); }
.toolbar { display: flex; align-items: center; gap: 12px; margin: 12px 0; }
.pager { margin-top: 12px; justify-content: flex-end; }
.muted { color: #909399; font-size: 12px; }
.en { font-size: 13px; line-height: 1.6; }
.pre { white-space: pre-line; }
.tier { margin-bottom: 12px; }
</style>
