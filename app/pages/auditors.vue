<script setup lang="ts">
// 审计员名册（M0（里程碑 0）工单 03）：左侧组织树、右侧名册（姓名、岗位、等级、授权专业），可按专业与单位筛选。只读。
// 等级与授权只作档案展示：等级没登记就显示「未登记」，不推算；授权按整专业的记录显示，不做任何操作拦截。
// 入册不看授权（M1（里程碑 1）工单 04 起入册看「审计员」角色绑定）：没有授权记录的审计员也在册，「授权专业」一栏显示「无」。
// 库里没有任何在用的角色绑定时（开发库尚未重跑种子）：名册为空且接口带可读提示 notice，页面上方显示提示条，表格空态文字不变。
import type { DisciplineOption, OrgNode, UserProfile } from '~~/server/utils/user-service'
import { isExpiredOn, todayInChina } from '~/utils/china-time'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '审计员档案' })

/** 组织分类的中文名；库里有而这里没列的分类只显示名称 */
const KIND_LABELS: Record<string, string> = { company: '公司', department: '部门', branch: '分公司', site: '站点' }

const organizations = ref<OrgNode[]>([])
const disciplines = ref<DisciplineOption[]>([])
const auditors = ref<UserProfile[]>([])
/** 空名册的可读提示：库里没有任何在用的角色绑定时（开发库尚未重跑种子）接口给出，显示在表格上方 */
const rosterNotice = ref<string | null>(null)
const disciplineFilter = ref('')
/** 单位筛选：空值表示不限单位（看全部），选中组织树里的节点后是它的标识。组织树的高亮也跟着它走 */
const organizationFilter = ref<number | null>(null)
const loading = ref(true)
const loadError = ref<string | null>(null)
/** 人数：名册不分页、一次取全，就是当前名单的长度 */
const total = computed(() => auditors.value.length)

function findOrg(nodes: OrgNode[], id: number | null): OrgNode | null {
  if (id === null) return null
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findOrg(node.children, id)
    if (found) return found
  }
  return null
}

const selectedOrgName = computed(() => findOrg(organizations.value, organizationFilter.value)?.name ?? '全部单位')

/** 今天，按中国时区算（设计文档第 5 节：界面按中国时区展示），不用浏览器本地时区；只用来如实标出有效期已过的授权 */
const today = todayInChina()

/** 「授权专业」一格要显示的内容 */
interface GrantCell {
  /** 状态为「有效」的授权，每条带中文专业名；悬停能看到专业码与有效期 */
  active: { code: string; name: string; expired: boolean; title: string }[]
  /** 已暂停或已撤销的授权条数（不逐条显示，只提示还有几条） */
  inactiveCount: number
}

const grantCell = (row: UserProfile): GrantCell => {
  const active = row.authorizations.filter((a) => a.status === 'active')
  return {
    active: active.map((a) => ({
      code: a.disciplineCode,
      name: a.disciplineName,
      expired: isExpiredOn(a.validUntil, today),
      title: `${a.disciplineCode}（${a.disciplineName}）· 有效期 ${a.validFrom} 至 ${a.validUntil}`,
    })),
    inactiveCount: row.authorizations.length - active.length,
  }
}

/** 表格用的行：名册行加上算好的「授权专业」一格（每行只算一次） */
const rows = computed(() => auditors.value.map((row) => ({ ...row, grants: grantCell(row) })))

// 页脚的两条说明只在与数据相符时才显示，数据回填后自动消失——页面不写死种子数据的现状
/** 最近一次查到人的名单：按部门筛选查不到人时没有行可判断，就拿这份名单来说明「为什么是空的」 */
const lastNonEmpty = ref<UserProfile[]>([])

/** 把组织树摊平成清单 */
function collectOrgs(nodes: OrgNode[]): OrgNode[] {
  return nodes.flatMap((n) => [n, ...collectOrgs(n.children)])
}

/** 名册里的人是否都挂在公司根节点（种子数据如此：样例名册没有部门一栏） */
const allAtCompany = computed(() => {
  const company = collectOrgs(organizations.value).find((o) => o.kind === 'company')
  return !!company && lastNonEmpty.value.length > 0 && lastNonEmpty.value.every((r) => r.organization.id === company.id)
})
/** 当前名单里的资质等级是否都还没有登记（样例名册没有等级一栏） */
const noGradeRegistered = computed(() => rows.value.length > 0 && rows.value.every((r) => r.grade === null))

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function loadAuditors() {
  const query = new URLSearchParams()
  if (disciplineFilter.value) query.set('discipline', disciplineFilter.value)
  if (organizationFilter.value !== null) query.set('organizationId', String(organizationFilter.value))
  const queryString = query.toString()
  const url: string = queryString ? `/api/roster/auditors?${queryString}` : '/api/roster/auditors'
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ items: UserProfile[]; notice?: string }>(url)
    if (seq !== loadSeq) return
    auditors.value = res.items
    rosterNotice.value = res.notice ?? null
    if (res.items.length) lastNonEmpty.value = res.items
    loadError.value = null
  } catch (err) {
    if (seq === loadSeq) {
      rosterNotice.value = null
      loadError.value = errorReason(err, '名册加载失败，请稍后重试')
    }
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function loadTreeAndDisciplines() {
  try {
    const [treeUrl, disciplineUrl]: [string, string] = ['/api/roster/organizations', '/api/disciplines']
    const [tree, list] = await Promise.all([
      $fetch<{ items: OrgNode[] }>(treeUrl),
      $fetch<{ items: DisciplineOption[] }>(disciplineUrl),
    ])
    organizations.value = tree.items
    disciplines.value = list.items
  } catch (err) {
    ElMessage.error(errorReason(err, '组织树与专业字典加载失败，请稍后重试'))
  }
}

/** 点组织树里的节点：按这个单位（含下级）筛选；树的高亮由 organizationFilter 带动 */
function onOrgChange(data: { id: number }) {
  organizationFilter.value = data.id
  loadAuditors()
}

/** 点「全部单位」：清掉单位筛选，树里谁都不再高亮 */
function selectAllOrgs() {
  if (organizationFilter.value === null) return
  organizationFilter.value = null
  loadAuditors()
}

function resetFilters() {
  const disciplineChanged = disciplineFilter.value !== ''
  disciplineFilter.value = ''
  organizationFilter.value = null
  // 专业筛选有变化时，上面的监听会自己触发加载；没变化时（当作刷新）在这里加载
  if (!disciplineChanged) loadAuditors()
}

watch(disciplineFilter, loadAuditors)

onMounted(() => {
  loadTreeAndDisciplines()
  loadAuditors()
})
</script>

<template>
  <div class="roster">
    <h2>审计员档案</h2>

    <div class="filterbar">
      <div class="field">
        <label>专业</label>
        <el-select v-model="disciplineFilter" clearable placeholder="全部专业" style="width: 200px">
          <el-option v-for="d in disciplines" :key="d.code" :value="d.code"
            :label="d.notApplicable ? `${d.name}（不适用）` : d.name" />
        </el-select>
      </div>
      <div class="field">
        <label>单位</label>
        <span class="filter-value">{{ selectedOrgName }}</span>
      </div>
      <el-button @click="resetFilters">重置</el-button>
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 人` }}</span>
    </div>

    <div class="panel">
      <div class="panel-body">
        <aside class="tree-pane">
          <div class="pane-title">组织（选一个单位筛选名册）</div>
          <div class="tree-scroll">
            <!-- 「全部单位」不是库里的组织，只是「不限单位」的入口：单独一行，不混进组织树 -->
            <button type="button" class="org-all" :class="{ active: organizationFilter === null }" @click="selectAllOrgs">
              全部单位
            </button>
            <el-tree :data="organizations" node-key="id" default-expand-all highlight-current
              :expand-on-click-node="false" :current-node-key="organizationFilter ?? undefined" @current-change="onOrgChange">
              <template #default="{ data }">
                <!-- 名称过长时省略并在悬停时给全称；分类标签不换行、不被挤掉 -->
                <span class="tree-node" :title="data.name">
                  <span class="tree-label">{{ data.name }}</span>
                  <span v-if="KIND_LABELS[data.kind]" class="tree-kind">{{ KIND_LABELS[data.kind] }}</span>
                </span>
              </template>
            </el-tree>
          </div>
        </aside>

        <section class="table-pane">
          <!-- 库里没有任何在用的角色绑定时（开发库尚未重跑种子），名册必为空：在表格上方显示接口给的可读提示；
               表格本身照常渲染，空态文字不变 -->
          <el-alert v-if="rosterNotice" type="warning" :closable="false" :title="rosterNotice" class="table-alert" />
          <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" class="table-alert" />
          <!-- 列宽之和要放得进 1280 宽的屏幕（内容区约 830 像素）：固定列合计 430，两个弹性列最小 250 与 170 -->
          <el-table v-else :data="rows" border size="small" height="100%" empty-text="当前条件下没有审计员">
            <el-table-column label="姓名" width="100">
              <template #default="{ row }"><b>{{ row.displayName }}</b></template>
            </el-table-column>
            <el-table-column prop="account" label="账号" width="120" />
            <el-table-column label="岗位" width="120">
              <template #default="{ row }">{{ row.jobTitle ?? '未登记' }}</template>
            </el-table-column>
            <el-table-column label="资质等级" width="90">
              <template #default="{ row }">
                <!-- 等级只作档案：没登记就说没登记，不按岗位或授权推算 -->
                <span v-if="row.grade">{{ row.grade }}</span>
                <span v-else class="muted">未登记</span>
              </template>
            </el-table-column>
            <el-table-column label="授权专业" min-width="250">
              <template #default="{ row }">
                <!-- 入册不看授权：没有「有效」授权记录的审计员，这一格就是「无」 -->
                <template v-if="row.grants.active.length">
                  <!-- 关掉标签自带的入场缩放动画：整表载入时几十个标签一起缩放，看着发花 -->
                  <el-tag v-for="g in row.grants.active" :key="g.code" size="small" effect="plain" class="discipline"
                    :type="g.expired ? 'info' : 'primary'" :title="g.title" disable-transitions>
                    {{ g.name }}{{ g.expired ? '（已过期）' : '' }}
                  </el-tag>
                </template>
                <span v-else class="muted">无</span>
                <span v-if="row.grants.inactiveCount" class="muted">另有 {{ row.grants.inactiveCount }} 条已暂停或已撤销</span>
              </template>
            </el-table-column>
            <el-table-column label="所属单位" min-width="170">
              <template #default="{ row }">{{ row.organization.name }}</template>
            </el-table-column>
          </el-table>
        </section>
      </div>
    </div>

    <p class="footnote">
      资质等级与专业授权仅作档案展示，不绑定操作权限。
      <template v-if="allAtCompany">名册里的人目前都挂在公司根节点，按部门筛选暂时查不到人。</template>
      <template v-if="noGradeRegistered">名册里的资质等级都还没有登记，显示为「未登记」。</template>
    </p>
  </div>
</template>

<style scoped>
/* 页面占满内容区：筛选条与脚注固定，中间卡片占剩余高度、表格在卡片内滚动（表头吸顶） */
.roster { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.panel { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.panel-body { flex: 1; min-height: 0; }
.tree-pane {
  box-sizing: border-box; width: 250px; flex: none; display: flex; flex-direction: column; min-height: 0;
  background: #fcfdfe; border-right: 1px solid #e1e8ee;
}
/* 窄屏时把组织栏收窄到 210 像素，给名册表格让出宽度（公司全称这时会省略显示，悬停可见全称） */
@media (max-width: 1360px) {
  .tree-pane { width: 210px; }
}
.tree-scroll { flex: 1; min-height: 0; overflow: auto; padding: 6px 7px 10px; }
/* 「全部单位」一行：外观对齐组织树的节点行（悬停、当前项的底色与树一致） */
.org-all {
  display: flex; align-items: center; width: 100%; height: 26px; margin-bottom: 2px; padding: 0 8px;
  border: 0; border-radius: 2px; background: transparent; color: #606266; font-size: 13px; text-align: left; cursor: pointer;
}
.org-all:hover { background: #f5f7fa; }
.org-all.active { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.tree-node { display: flex; align-items: center; min-width: 0; flex: 1; }
.tree-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.tree-kind { flex: none; margin-left: 6px; font-size: 11px; color: #99a9b4; }
.table-pane { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.table-alert { flex: none; }
.filter-value { color: #303133; font-size: 13px; }
.muted { color: #909399; font-size: 12px; }
.discipline { margin-right: 6px; }
.footnote { flex: none; margin: 8px 0 0; color: #909399; font-size: 12px; }
</style>
