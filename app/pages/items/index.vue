<script setup lang="ts">
// 条款库查询页（T5，基线 = 原型 m3「事项清单」）：从已发布条款多维检索标准条款，只读（ITEM-04）。
// 数据全部来自库内已发布条款（发布事务写入），不用演示假数据；中文区域如实显示「待翻译」（演示边界 D3）。
// 工单 10（M2（里程碑 2，计划与执行）收尾）：条款详情抽屉加只读「关联检查单」区块——数据来自 M1（里程碑 1）
// 落点 GET /api/checklists?standardItemId=<条款标识>（D20 已裁定点亮；不新增接口），列出引用该条款的检查单。
import type { ItemDetail, LibraryItemRow } from '~~/server/utils/item-library-service'
import type { ChecklistListRow } from '~~/server/utils/checklist-query-service'
import type { DisciplineOption } from '~~/server/utils/user-service'
import { errorReason } from '~/utils/error-reason'
import { checklistStatusLabel } from '~/utils/checklist-labels'
import { FIVE_CHOICES, markerLabel, MARKER_OPTIONS, natureLabel, natureTag, translationLabel } from '~/utils/standard-labels'

useHead({ title: '事项清单' })

const disciplines = ref<DisciplineOption[]>([])
const versions = ref<{ code: string; name: string }[]>([])
const items = ref<{ total: number; items: LibraryItemRow[] }>({ total: 0, items: [] })
const loading = ref(true)
const loadError = ref<string | null>(null)

// —— 筛选状态：树（专业/子部分）、下拉（版本/性质/标记）、检索词（输入与应用分开） ——
const disciplineFilter = ref('')
const subsectionFilter = ref('')
const versionFilter = ref('')
const natureFilter = ref('')
const markerFilter = ref<string[]>([])
const searchInput = ref('')
const appliedQuery = ref('')
const page = ref(1)
const SIZE = 10

// 左侧专业树的数据：已发布条款按（版本, 专业, 子部分）聚合出的组单视图（与标准检查单页同一口径）
interface TreeSubsection { code: string; title: string; count: number }
interface TreeDiscipline { code: string; name: string; notApplicable: boolean; count: number; subsections: TreeSubsection[] }

const tree = ref<TreeDiscipline[]>([])

const drawerOpen = ref(false)
const drawer = ref<ItemDetail | null>(null)
const drawerLoading = ref(false)

// 「关联检查单」（工单 10，D20）：随详情一起取——生效版本里引用了该条款的检查单（M1（里程碑 1）落点接口）
const relatedChecklists = ref<ChecklistListRow[]>([])
const relatedLoading = ref(false)

const KIND_LABELS: Record<string, string> = { standard: '标准检查单', custom_standard: '自制检查单' }

function buildQuery(): string {
  const qp = new URLSearchParams()
  if (versionFilter.value) qp.set('version', versionFilter.value)
  if (disciplineFilter.value) qp.set('discipline', disciplineFilter.value)
  if (subsectionFilter.value) qp.set('subsection', subsectionFilter.value)
  if (appliedQuery.value) qp.set('q', appliedQuery.value)
  if (natureFilter.value) qp.set('nature', natureFilter.value)
  for (const m of markerFilter.value) qp.append('marker', m) // 标记可多选：同名参数逐个追加
  qp.set('size', String(SIZE))
  if (page.value > 1) qp.set('page', String(page.value))
  return qp.toString()
}

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function loadItems() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ total: number; items: LibraryItemRow[] }>(`/api/standard/items?${buildQuery()}`)
    if (seq !== loadSeq) return
    items.value = res
    loadError.value = null
  } catch (err) {
    if (seq === loadSeq) loadError.value = errorReason(err, '条款查询失败，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function loadTree() {
  try {
    const qp = new URLSearchParams()
    if (versionFilter.value) qp.set('version', versionFilter.value)
    const [groupRes, discRes] = await Promise.all([
      $fetch<{ groups: { disciplineCode: string; subsectionCode: string; subsectionTitle: string | null; itemCount: number }[] }>(`/api/standard/checklists?${qp.toString()}`),
      $fetch<{ items: DisciplineOption[] }>('/api/disciplines'),
    ])
    const byDisc = new Map<string, TreeSubsection[]>()
    for (const g of groupRes.groups) {
      const subs = byDisc.get(g.disciplineCode) ?? []
      subs.push({
        code: g.subsectionCode,
        title: g.subsectionTitle ?? '',
        count: g.itemCount,
      })
      byDisc.set(g.disciplineCode, subs)
    }
    tree.value = discRes.items.map((d) => {
      const subsections = (byDisc.get(d.code) ?? [])
        .sort((a, z) => a.code.localeCompare(z.code, undefined, { numeric: true }))
      return {
        code: d.code, name: d.name, notApplicable: d.notApplicable,
        count: subsections.reduce((s, x) => s + x.count, 0),
        subsections,
      }
    })
  } catch (err) {
    ElMessage.error(errorReason(err, '专业树加载失败，请稍后重试'))
  }
}

async function loadMeta() {
  try {
    versions.value = (await $fetch<{ items: { code: string; name: string }[] }>('/api/standard/versions')).items
  } catch (err) {
    ElMessage.error(errorReason(err, '标准版本加载失败，请稍后重试'))
  }
}

// —— 筛选交互 ——
function selectDiscipline(code: string) {
  disciplineFilter.value = code
  subsectionFilter.value = ''
  page.value = 1
  loadItems()
}

function selectSubsection(code: string) {
  subsectionFilter.value = code
  page.value = 1
  loadItems()
}

function selectAllDisciplines() {
  if (!disciplineFilter.value && !subsectionFilter.value) return
  disciplineFilter.value = ''
  subsectionFilter.value = ''
  page.value = 1
  loadItems()
}

/** 版本切换：树与条款都要按新版本重算 */
function onVersionChange() {
  page.value = 1
  loadTree()
  loadItems()
}

function applySearch() {
  appliedQuery.value = searchInput.value.trim()
  page.value = 1
  loadItems()
}

function resetFilters() {
  versionFilter.value = ''
  natureFilter.value = ''
  markerFilter.value = []
  searchInput.value = ''
  appliedQuery.value = ''
  disciplineFilter.value = ''
  subsectionFilter.value = ''
  page.value = 1
  loadTree()
  loadItems()
}

watch(natureFilter, () => { page.value = 1; loadItems() })
watch(markerFilter, () => { page.value = 1; loadItems() })
watch(page, loadItems)

/** 打开条款详情（类型化箭头参数的写法与导入页一致：表格插槽的行类型默认是宽松记录） */
async function openDetail(row: LibraryItemRow) {
  drawerLoading.value = true
  drawerOpen.value = true
  relatedChecklists.value = []
  try {
    drawer.value = await $fetch<ItemDetail>(`/api/standard/items/${row.id}`)
  } catch (err) {
    ElMessage.error(errorReason(err, '条款详情加载失败，请稍后重试'))
    drawerOpen.value = false
    drawerLoading.value = false
    return
  }
  drawerLoading.value = false
  await loadRelatedChecklists(row.id)
}

/** 「关联检查单」（工单 10，D20）：M1（里程碑 1）落点 GET /api/checklists?standardItemId=<条款标识>；
 *  取不到时区块显示提示（不拦详情本身） */
async function loadRelatedChecklists(itemId: number) {
  relatedLoading.value = true
  try {
    const res = await $fetch<{ items: ChecklistListRow[] }>(`/api/checklists?standardItemId=${itemId}&size=100`)
    relatedChecklists.value = res.items
  } catch {
    relatedChecklists.value = []
  } finally {
    relatedLoading.value = false
  }
}

const criterionCount = (d: ItemDetail) => d.maturity?.tiers.reduce((s, t) => s + t.items.length, 0) ?? 0

onMounted(() => {
  loadMeta()
  loadTree()
  loadItems()
})
</script>

<template>
  <div class="library">
    <h2>事项清单</h2>

    <!-- 空库引导：还没有任何已发布版本时，整页只给入口说明 -->
    <template v-if="!loading && versions.length === 0 && items.total === 0">
      <el-empty description="条款库还没有已发布的标准版本">
        <el-button type="primary" @click="navigateTo('/items/import')">去标准导入页完成一次发布入库</el-button>
      </el-empty>
      <p class="footnote">本页数据全部来自已发布条款；发布流程见侧栏「标准导入」（受控导入 → 解析预览 → 人工校核 → 发布入库）。</p>
    </template>

    <template v-else>
      <div class="filterbar">
        <div class="field">
          <label>标准版本</label>
          <el-select v-model="versionFilter" clearable placeholder="全部版本" style="width: 190px" @change="onVersionChange">
            <el-option v-for="v in versions" :key="v.code" :value="v.code" :label="v.name" :title="v.name" />
          </el-select>
        </div>
        <div class="field">
          <label>性质</label>
          <el-select v-model="natureFilter" clearable placeholder="全部性质" style="width: 130px">
            <el-option value="S" label="强制（shall）" />
            <el-option value="RP" label="建议（should）" />
          </el-select>
        </div>
        <div class="field">
          <label>标记</label>
          <el-select v-model="markerFilter" multiple collapse-tags collapse-tags-tooltip clearable
            placeholder="含任一选中标记" style="width: 220px">
            <el-option v-for="m in MARKER_OPTIONS" :key="m" :value="m" :label="markerLabel(m)" />
          </el-select>
        </div>
        <div class="field">
          <label>条款检索</label>
          <el-input v-model="searchInput" placeholder="条款编号 / 正文关键词" style="width: 250px" clearable
            @keyup.enter="applySearch" @clear="applySearch" />
        </div>
        <el-button type="primary" @click="applySearch">查询</el-button>
        <el-button @click="resetFilters">重置</el-button>
        <span class="push muted">{{ loading ? '正在加载…' : `当前筛选 ${items.total} 条` }}</span>
      </div>

      <div class="panel">
        <div class="panel-body">
          <aside class="tree-pane">
            <div class="pane-title">专业（点专业或子部分筛选）</div>
            <div class="tree-scroll">
              <button type="button" class="tree-all" :class="{ active: !disciplineFilter && !subsectionFilter }" @click="selectAllDisciplines">
                全部专业<span class="tree-count">{{ tree.reduce((s, d) => s + d.count, 0) }}</span>
              </button>
              <div v-for="d in tree" :key="d.code" class="tree-group">
                <button type="button" class="tree-row" :class="{ active: disciplineFilter === d.code && !subsectionFilter }"
                  :title="`${d.code}（${d.name}）`" @click="selectDiscipline(d.code)">
                  <span class="tree-code">{{ d.code }}</span>
                  <span class="tree-name">{{ d.name }}{{ d.notApplicable ? '（不适用）' : '' }}</span>
                  <span class="tree-count">{{ d.count }}</span>
                </button>
                <!-- 只展开当前选中的专业，子部分列在专业行下 -->
                <button v-for="s in disciplineFilter === d.code ? d.subsections : []" :key="s.code" type="button"
                  class="tree-row child" :class="{ active: subsectionFilter === s.code }"
                  :title="`${d.code} ${s.code} ${s.title}`.trim()" @click="selectSubsection(s.code)">
                  <span class="tree-code sub">{{ d.code }} {{ s.code }}</span>
                  <span class="tree-name">{{ s.title }}</span>
                  <span class="tree-count">{{ s.count }}</span>
                </button>
              </div>
            </div>
            <div class="pane-title tree-note">专业 → 子部分 → 条款</div>
          </aside>

          <section class="table-pane">
            <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" class="table-alert" />
            <el-table v-else :data="items.items" border size="small" height="100%"
              :empty-text="disciplineFilter === 'CAB' ? '客舱专业在当前货运运行场景中不适用' : '当前筛选条件下没有条款'"
              @row-click="(r: LibraryItemRow) => openDetail(r)">
              <el-table-column label="条款编号" width="120">
                <template #default="{ row }">
                  <el-button link type="primary" class="code-link" @click.stop="openDetail(row as LibraryItemRow)">{{ row.code }}</el-button>
                </template>
              </el-table-column>
              <el-table-column prop="textEn" label="标准要求（英文原文）" min-width="340" show-overflow-tooltip />
              <el-table-column label="子部分" min-width="180" show-overflow-tooltip>
                <template #default="{ row }">
                  <span :title="row.subsectionTitle ?? ''">{{ row.subsectionCode }} {{ row.subsectionTitle ?? '' }}</span>
                </template>
              </el-table-column>
              <el-table-column label="性质" width="80">
                <template #default="{ row }">
                  <el-tag size="small" :type="natureTag(row.nature).type">{{ natureTag(row.nature).label }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column label="条款标记" min-width="190" show-overflow-tooltip>
                <template #default="{ row }">{{ row.markers.map(markerLabel).join('　') || '—' }}</template>
              </el-table-column>
              <el-table-column prop="versionCode" label="版本" width="90" />
              <el-table-column label="操作" width="70" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click.stop="openDetail(row as LibraryItemRow)">查看</el-button>
                </template>
              </el-table-column>
            </el-table>
          </section>
        </div>
      </div>

      <div class="pager-row">
        <el-pagination v-model:current-page="page" :page-size="SIZE" :total="items.total" layout="prev, pager, next, total" />
      </div>

      <p class="footnote">
        标准条款只读：本页没有编辑入口，条款内容的变更随标准版本维护（受控导入 → 人工校核 → 发布入库）进行。
        中文译文未入库，统一显示「待翻译」（演示边界 D3：本阶段只入库英文原文）。
      </p>
    </template>

    <!-- 条款详情（只读）：编号、正文、标记、性质、五选一、审计行动、指导材料、判据三档、中文待翻译 -->
    <el-drawer v-model="drawerOpen" :title="drawer?.code ?? '条款详情'" size="52%" class="detail-drawer">
      <p v-if="drawerLoading && !drawer" class="muted">正在加载条款详情…</p>
      <template v-if="drawer">
        <el-descriptions :column="2" border size="small" class="desc">
          <el-descriptions-item label="标准版本">{{ drawer.versionName }}（{{ drawer.versionCode }}）</el-descriptions-item>
          <el-descriptions-item label="专业">{{ drawer.disciplineCode }}（{{ drawer.disciplineName }}）</el-descriptions-item>
          <el-descriptions-item label="子部分">{{ drawer.subsectionCode }} {{ drawer.subsectionTitle ?? '' }}</el-descriptions-item>
          <el-descriptions-item label="性质">{{ natureLabel(drawer.nature) }}</el-descriptions-item>
          <el-descriptions-item label="条款标记">{{ drawer.markers.map(markerLabel).join('　') || '无' }}</el-descriptions-item>
          <el-descriptions-item label="中文译文">
            <el-tag size="small" type="info">{{ translationLabel(drawer.translationStatus) }}</el-tag>
          </el-descriptions-item>
        </el-descriptions>

        <h4>标准要求（英文原文）</h4>
        <!-- 正文格内嵌的适用性表（Conformance Applicability）随正文还原成表格（StandardText） -->
        <StandardText :text="drawer.textEn" />

        <h4>中文要求</h4>
        <p class="pending-zh">待翻译（本阶段只入库英文原文，不引入演示翻译）</p>

        <h4>五选一（审计执行时的评估选项，此处只读展示）</h4>
        <ul class="five">
          <li v-for="f in FIVE_CHOICES" :key="f">☐ {{ f }}</li>
        </ul>
        <p class="muted">评估勾选在检查实施阶段进行，条款库不提供填写入口。</p>

        <h4>审计行动清单（{{ drawer.actions.length }} 项）</h4>
        <ul v-if="drawer.actions.length" class="actions">
          <li v-for="(a, i) in drawer.actions" :key="i" class="en">{{ a }}</li>
        </ul>
        <p v-else class="muted">无</p>

        <h4>指导材料</h4>
        <StandardText v-if="drawer.guidance" :text="drawer.guidance" />
        <p v-else class="muted">无</p>

        <!-- 引用的章节级表（需求 ITEM-06）：正文或指导材料提到的「Table x.y」，原文按行列展示；外部文件的表号照实说明 -->
        <template v-if="drawer.referencedTables.length">
          <h4>引用的章节级表（{{ drawer.referencedTables.length }} 张）</h4>
          <div v-for="t in drawer.referencedTables" :key="t.no" class="ref-table">
            <template v-if="t.lines.length"><StandardText :text="t.lines.join('\n')" /></template>
            <p v-else class="muted">Table {{ t.no }}：不在已发布的标准分册里（可能出自 DGR（危险品规则）等外部文件，或对应分册尚未发布）。</p>
          </div>
        </template>

        <template v-if="drawer.maturity">
          <h4>成熟度评估（{{ criterionCount(drawer) }} 条判据，三档）</h4>
          <p class="sub-label">期望结果</p>
          <p class="en">{{ drawer.maturity.desired || '—' }}</p>
          <p class="sub-label">适用性考虑</p>
          <p class="en">{{ drawer.maturity.suitability || '—' }}</p>
          <div v-for="t in drawer.maturity.tiers" :key="t.level" class="tier">
            <b>{{ t.level }}</b>
            <p v-for="i in t.items" :key="i.seq" class="en"><code>{{ i.seq }}</code> {{ i.text }}</p>
          </div>
        </template>
        <!-- 空态按标记判空（R06 返工）：[MA]（成熟度评估）标记在而判据空 ≠ 不适用——两种状态分开说，如实区分 -->
        <template v-else-if="drawer.markers.includes('[MA]')">
          <h4>成熟度评估</h4>
          <p class="muted">本条款带 [MA]（成熟度评估）标记，但库内暂无判据内容——标记存在，判据待发布（或未随发布入库），请核对来源批次。</p>
        </template>
        <template v-else>
          <h4>成熟度评估</h4>
          <p class="muted">本条款不适用成熟度评估（无 [MA]（成熟度评估）标记）。</p>
        </template>

        <!-- 关联检查单（工单 10，D20）：只读区块——生效版本里引用了该条款的检查单（M1（里程碑 1）落点接口，不新增接口） -->
        <h4>关联检查单（引用本条款的检查单）</h4>
        <p v-if="relatedLoading" class="muted">正在加载关联检查单…</p>
        <el-table v-else-if="relatedChecklists.length" :data="relatedChecklists" border size="small" class="related-table">
          <el-table-column prop="code" label="编号" width="120" />
          <el-table-column prop="name" label="名称" min-width="200" show-overflow-tooltip />
          <el-table-column label="种类" width="110">
            <template #default="{ row }">{{ KIND_LABELS[(row as ChecklistListRow).kind] ?? (row as ChecklistListRow).kind }}</template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">{{ checklistStatusLabel[(row as ChecklistListRow).status] ?? (row as ChecklistListRow).status }}</template>
          </el-table-column>
          <el-table-column label="当前生效版本" width="110">
            <template #default="{ row }">
              {{ (row as ChecklistListRow).effectiveRevisionNo !== null ? `第 ${(row as ChecklistListRow).effectiveRevisionNo} 版` : '—' }}
            </template>
          </el-table-column>
        </el-table>
        <p v-else class="muted">暂无关联检查单（还没有检查单的生效版本引用本条款）。</p>

        <h4>附件</h4>
        <p v-if="drawer.annex.hasAnnex" class="muted">
          本条款带附件（见原文）：请到「标准导入」页打开批次 {{ drawer.annex.batchId }} 下载批次原件核对。
          批次原件的下载已按人授权控制（M1（里程碑 1）工单 02）：需持有「下载标准导入批次原件」权限（standard.archive.download）。
        </p>
        <p v-else class="muted">无</p>

        <p class="muted detail-foot">标准条款只读：详情不提供编辑入口；如需变更条款内容，请走标准版本维护（导入发布）流程。</p>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
/* 页面占满内容区：标题/筛选条/分页/脚注固定，中间卡片占剩余高度、表格在卡片内滚动（表头吸顶） */
.library { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.panel { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.panel-body { flex: 1; min-height: 0; }
.tree-pane {
  box-sizing: border-box; width: 250px; flex: none; display: flex; flex-direction: column; min-height: 0;
  background: #fcfdfe; border-right: 1px solid #e1e8ee;
}
@media (max-width: 1360px) {
  .tree-pane { width: 210px; }
}
.tree-scroll { flex: 1; min-height: 0; overflow: auto; padding: 6px 7px 10px; }
.tree-note { border-top: 1px solid #f0f0f0; border-bottom: 0; }
.tree-all, .tree-row {
  display: flex; align-items: center; gap: 5px; width: 100%; height: 28px; margin-bottom: 2px; padding: 0 8px;
  border: 0; border-radius: 2px; background: transparent; color: #606266; font-size: 13px; text-align: left; cursor: pointer;
}
.tree-all { font-weight: 600; }
.tree-all:hover, .tree-row:hover { background: #f5f7fa; }
.tree-all.active, .tree-row.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.tree-row.child { padding-left: 20px; height: 26px; }
.tree-code { flex: none; font-weight: 600; font-size: 12px; }
.tree-code.sub { font-weight: 400; }
.tree-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tree-count { flex: none; margin-left: auto; color: #99a9b4; font-size: 12px; }
.table-pane { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.table-alert { flex: none; }
.code-link { padding: 0; font-weight: 600; }
.pager-row { flex: none; display: flex; justify-content: flex-end; margin-top: 10px; }
.footnote { flex: none; margin: 8px 0 0; color: #909399; font-size: 12px; }
.muted { color: #909399; font-size: 12px; }
.desc { margin-bottom: 16px; }
h4 { margin: 16px 0 6px; font-size: 13px; color: #23516f; }
.en { margin: 0; font-size: 13px; line-height: 1.6; }
.pre { white-space: pre-line; }
.ref-table { margin-bottom: 8px; padding: 8px 10px; border: 1px solid #e4ebf0; border-radius: 3px; background: #fafcfd; }
.pending-zh { margin: 0; padding: 8px 10px; background: #f4f4f5; border-radius: 4px; color: #909399; font-size: 13px; }
.five { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.9; }
.actions { margin: 0; padding-left: 18px; }
.actions li { margin: 2px 0; font-size: 13px; line-height: 1.6; }
.sub-label { margin: 6px 0 2px; font-size: 12px; color: #606266; }
.tier { margin-bottom: 12px; }
.tier code { color: var(--el-color-primary); }
.detail-foot { margin-top: 20px; padding-top: 10px; border-top: 1px dashed var(--el-border-color); }
.related-table { margin-bottom: 4px; }
</style>
