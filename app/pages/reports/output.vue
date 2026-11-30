<script setup lang="ts">
// 输出参数配置页（M4（里程碑 4，报告）工单 01，PDF-02/PDF-03、D8——仓库首个配置写入口）：
// 编辑 report_output 的取值（字体清单、水印四参〔内容/透明度/位置/角度〕、页面参数〔方向/边距/页码样式〕），
// 保存写新修订号、旧版自动转 historical（历史——照 app_setting 版本化惯例），修改记操作日志 config.update。
// 页面只读登录即可；修改需 report.template.manage（服务端权限闸在取 body 之前）。
// 全局设置变化不自动改变已定稿报告（PDF-03）——新报告创建时取当前值快照（工单 03 落地，页面文案如实说明）。
// 字体清单只作配置登记：中文字体文件（Noto Sans SC〔思源黑体〕等）自工单 06 起入 assets（资源目录）。
import type { ReportOutputValue } from '~~/server/utils/setting-service'
import { useAuthStore } from '~/stores/auth'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

/** 页签（原型 m6（符合性报告）「PDF 参数配置」：字体配置／水印配置；页面版式单列一个页签）——同一份配置、同一个保存按钮 */
const route = useRoute()
const section = computed<'font' | 'watermark' | 'page'>(() => {
  const q = route.query.tab
  return q === 'watermark' || q === 'page' ? q : 'font'
})
const SECTION_TITLE = { font: '字体配置', watermark: '水印配置', page: '页面版式' } as const
useHead({ title: () => SECTION_TITLE[section.value] })

const auth = useAuthStore()
/** 修改权（report.template.manage）；服务端校验不依赖按钮显隐 */
const canManage = computed(() => auth.can('report.template.manage'))

interface RevisionRow { revisionNo: number; status: string; createdAt: string }

const current = ref<{ revisionNo: number; value: ReportOutputValue } | null>(null)
const revisions = ref<RevisionRow[]>([])
const hasActive = ref(true)
const loading = ref(true)
const loadError = ref<string | null>(null)
const saving = ref(false)

// ---------- 表单模型（加载当前值后填充；字体清单是数组——增删行编辑） ----------

const fontRows = ref<{ family: string; note: string }[]>([])
const watermark = reactive({ content: '', opacity: 0.12, position: 'center' as 'center' | 'tile', angle: 45 })
const page = reactive({
  orientation: 'portrait' as 'portrait' | 'landscape',
  marginTop: 20, marginRight: 18, marginBottom: 20, marginLeft: 18,
  pageNumber: 'bottom-center' as 'none' | 'bottom-center' | 'bottom-right',
})

function fillForm(value: ReportOutputValue) {
  fontRows.value = value.fonts.map((f) => ({ family: f.family, note: f.note ?? '' }))
  watermark.content = value.watermark.content
  watermark.opacity = value.watermark.opacity
  watermark.position = value.watermark.position
  watermark.angle = value.watermark.angle
  page.orientation = value.page.orientation
  page.marginTop = value.page.marginMm.top
  page.marginRight = value.page.marginMm.right
  page.marginBottom = value.page.marginMm.bottom
  page.marginLeft = value.page.marginMm.left
  page.pageNumber = value.page.pageNumber
}

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const res = await $fetch<{ current: { revisionNo: number; value: ReportOutputValue } | null; revisions: RevisionRow[]; hasActive: boolean }>('/api/reports/output')
    current.value = res.current
    revisions.value = res.revisions
    hasActive.value = res.hasActive
    if (res.current) fillForm(res.current.value)
  } catch (err) {
    loadError.value = errorReason(err, '输出参数加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

onMounted(load)

function addFontRow() {
  fontRows.value.push({ family: '', note: '' })
}

function removeFontRow(index: number) {
  fontRows.value.splice(index, 1)
}

/** 组装取值并保存（形状与范围校验在服务层——这里只做表单必填的轻提示） */
async function save() {
  if (!fontRows.value.length || fontRows.value.some((f) => !f.family.trim())) {
    ElMessage.warning('字体清单至少一项，且每项都要填字体名')
    return
  }
  if (!watermark.content.trim()) {
    ElMessage.warning('请填写水印内容')
    return
  }
  saving.value = true
  try {
    const saved = await $fetch<{ revisionNo: number }>('/api/reports/output', {
      method: 'PUT',
      body: {
        fonts: fontRows.value.map((f) => ({ family: f.family.trim(), ...(f.note.trim() ? { note: f.note.trim() } : {}) })),
        watermark: { content: watermark.content.trim(), opacity: watermark.opacity, position: watermark.position, angle: watermark.angle },
        page: {
          orientation: page.orientation,
          marginMm: { top: page.marginTop, right: page.marginRight, bottom: page.marginBottom, left: page.marginLeft },
          pageNumber: page.pageNumber,
        },
      },
    })
    ElMessage.success(`输出参数已保存（新修订号 ${saved.revisionNo}，旧版自动转为历史版本；修改已记入操作日志）`)
    await load()
  } catch (err) {
    ElMessage.error(errorReason(err, '保存输出参数失败，请稍后重试'))
  } finally {
    saving.value = false
  }
}

const statusLabelOf = (status: string) => (status === 'active' ? '当前生效' : status === 'historical' ? '历史版本' : status)
</script>

<template>
  <div class="report-output">
    <h2>{{ SECTION_TITLE[section] }}</h2>
    <!-- 页头说明：参数的用途与边界（PDF-02/PDF-03） -->
    <el-alert type="info" :closable="false" class="head-note"
      title="字体、水印与页面版式是报告导出 Word（微软文字处理格式）/PDF（便携文档格式）时的全局默认参数，三个页签共用一份配置。"
      description="每次保存形成一个新版本，旧版本转为历史；新报告创建时记下当时的参数，已定稿报告不受之后的修改影响。可配置水印不等于已满足 IATA（国际航协）正式报送规范。" />

    <el-skeleton v-if="loading" :rows="6" animated class="pad" />
    <el-result v-else-if="loadError" icon="warning" title="输出参数加载失败" :sub-title="loadError">
      <template #extra><el-button type="primary" @click="load">重试</el-button></template>
    </el-result>
    <template v-else>
      <el-alert v-if="!hasActive" type="warning" :closable="false" class="head-note"
        title="这个库里还没有生效的输出参数配置（种子数据未装入或取值不可用）。请重跑种子装入配置后再维护。" />

      <div class="panel form-pane">
        <template v-if="section === 'font'">
        <div class="pane-title">字体清单（导出时嵌入的字体）</div>
        <el-table :data="fontRows" border size="small" :show-header="canManage" empty-text="至少一项字体">
          <el-table-column v-if="canManage" label="序号" width="60" type="index" />
          <el-table-column label="字体名">
            <template #default="{ row }">
              <el-input v-if="canManage" v-model="(row as { family: string }).family" maxlength="100" placeholder="如 Noto Sans SC（思源黑体）" />
              <span v-else>{{ (row as { family: string }).family }}</span>
            </template>
          </el-table-column>
          <el-table-column label="备注" min-width="220">
            <template #default="{ row }">
              <el-input v-if="canManage" v-model="(row as { note: string }).note" maxlength="200" placeholder="用途备注（可选）" />
              <span v-else>{{ (row as { note: string }).note || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column v-if="canManage" label="操作" width="80">
            <template #default="{ $index }">
              <el-button link type="danger" :disabled="fontRows.length <= 1" @click="removeFontRow($index)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-button v-if="canManage" size="small" class="add-font" @click="addFontRow">增加字体</el-button>
        <p class="muted">中文字体文件（Noto Sans SC〔思源黑体〕等）随系统分发，导出 PDF（便携文档格式）时嵌入。</p>

        <div class="font-preview">
          <div class="pane-title">默认字体预览（第一项）</div>
          <div class="preview-line" :style="{ fontFamily: `'${(fontRows[0]?.family ?? '').replace(/（.*$/, '')}', sans-serif` }">
            IOSA Conformance Report · ORG 2.1.4 · 运行质量审计 · 符合性报告 · 0123456789
          </div>
        </div>
        </template>

        <template v-if="section === 'watermark'">
        <div class="pane-title">水印参数</div>
        <el-form label-width="110px" class="form" :disabled="!canManage">
          <el-form-item label="内容" required>
            <el-input v-model="watermark.content" maxlength="100" placeholder="如 邮航质量审计内部资料" />
          </el-form-item>
          <el-form-item label="透明度">
            <el-input-number v-model="watermark.opacity" :min="0.01" :max="1" :step="0.01" :precision="2" />
            <span class="muted inline-hint">0—1（越大越实）</span>
          </el-form-item>
          <el-form-item label="位置">
            <el-radio-group v-model="watermark.position">
              <el-radio value="center">居中单排</el-radio>
              <el-radio value="tile">平铺</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="角度（度）">
            <el-input-number v-model="watermark.angle" :min="0" :max="360" :step="5" />
          </el-form-item>
        </el-form>

        <div class="pane-title">实时效果预览</div>
        <div class="wm-preview">
          <div class="wm-page">
            <div class="wm-head">IOSA Conformance Report</div>
            <div class="wm-sub">China Postal Airlines Co. Ltd · Registration Period</div>
            <template v-if="watermark.content">
              <div v-if="watermark.position === 'center'" class="wm-text center"
                :style="{ opacity: watermark.opacity, transform: `translate(-50%, -50%) rotate(-${watermark.angle}deg)` }">{{ watermark.content }}</div>
              <div v-else class="wm-tile" :style="{ opacity: watermark.opacity }">
                <span v-for="n in 12" :key="n" :style="{ transform: `rotate(-${watermark.angle}deg)` }">{{ watermark.content }}</span>
              </div>
            </template>
          </div>
          <p class="muted">示意预览，不含真实报告数据；实际效果以导出的 PDF（便携文档格式）为准。</p>
        </div>
        </template>

        <template v-if="section === 'page'">
        <div class="pane-title">页面版式</div>
        <el-form label-width="110px" class="form" :disabled="!canManage">
          <el-form-item label="方向">
            <el-radio-group v-model="page.orientation">
              <el-radio value="portrait">纵向</el-radio>
              <el-radio value="landscape">横向</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="边距（毫米）">
            <div class="margins">
              <span class="muted">上</span><el-input-number v-model="page.marginTop" :min="0" :max="100" />
              <span class="muted">右</span><el-input-number v-model="page.marginRight" :min="0" :max="100" />
              <span class="muted">下</span><el-input-number v-model="page.marginBottom" :min="0" :max="100" />
              <span class="muted">左</span><el-input-number v-model="page.marginLeft" :min="0" :max="100" />
            </div>
          </el-form-item>
          <el-form-item label="页码样式">
            <el-radio-group v-model="page.pageNumber">
              <el-radio value="none">无页码</el-radio>
              <el-radio value="bottom-center">页脚居中</el-radio>
              <el-radio value="bottom-right">页脚右侧</el-radio>
            </el-radio-group>
          </el-form-item>
        </el-form>

        </template>

        <div v-if="canManage" class="actions">
          <el-button type="primary" :loading="saving" @click="save">保存（形成新版本）</el-button>
          <span class="muted">保存后旧版本转为历史，修改记入操作日志。</span>
        </div>
        <p v-else class="muted">修改输出参数需质量审计管理人员权限；当前为只读视图。</p>
      </div>

      <div class="panel history-pane">
        <div class="pane-title">版本沿革</div>
        <el-table :data="revisions" border size="small" empty-text="还没有任何版本">
          <el-table-column prop="revisionNo" label="修订号" width="90" align="center" />
          <el-table-column label="状态" width="120">
            <template #default="{ row }">
              <el-tag size="small" :type="(row as RevisionRow).status === 'active' ? 'success' : 'info'" disable-transitions>
                {{ statusLabelOf((row as RevisionRow).status) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="录入时间" width="180">
            <template #default="{ row }">{{ formatChinaTime((row as RevisionRow).createdAt) }}</template>
          </el-table-column>
        </el-table>
        <p class="muted">当前生效：{{ current ? `第 ${current.revisionNo} 版` : '—' }}；同一时刻只有一个生效版本。</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.report-output { height: 100%; display: flex; flex-direction: column; min-height: 0; overflow: auto; padding-right: 4px; }
.head-note { margin-bottom: 10px; flex: none; }
.pad { padding: 16px; }
.panel { border: 1px solid #e4edf3; border-radius: 4px; padding: 10px 14px; margin-bottom: 12px; background: #fff; }
.pane-title { font-size: 13px; font-weight: 600; color: #303133; margin: 6px 0 8px; }
.form { max-width: 620px; }
.muted { color: #909399; font-size: 12px; }
.inline-hint { margin-left: 8px; }
.add-font { margin: 8px 0; }
.margins { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.actions { display: flex; align-items: center; gap: 12px; margin-top: 10px; }
.font-preview { margin-top: 12px; }
.preview-line { border: 1px dashed #dcdfe6; border-radius: 4px; padding: 12px; font-size: 16px; }
.wm-preview { max-width: 520px; }
.wm-page { position: relative; height: 300px; border: 1px solid #dcdfe6; border-radius: 4px; background: #fff; overflow: hidden; padding: 24px; }
.wm-head { font-size: 18px; font-weight: 600; color: #1f5f8b; }
.wm-sub { font-size: 12px; color: #606266; margin-top: 6px; }
.wm-text { position: absolute; left: 50%; top: 50%; font-size: 28px; font-weight: 700; color: #909399; white-space: nowrap; }
.wm-tile { position: absolute; inset: 0; display: grid; grid-template-columns: repeat(3, 1fr); align-items: center; justify-items: center; }
.wm-tile span { font-size: 14px; color: #909399; white-space: nowrap; }
</style>
