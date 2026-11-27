<script setup lang="ts">
// 操作日志（M1（里程碑 1，检查单）工单 05，需求 SYS-08）：登录与敏感操作日志的只读查询页。
// 侧栏入口只对持 log.operation.view 的人显示（app/layouts/default.vue，规格「菜单访问」一节）；
// 服务端校验不依赖菜单——没有权限的人直接打开这个地址，页面如实显示接口的 403 原因。
// 时间按中国时区显示（零时区时间串入库、界面换算，与既有页面同一做法）；登录失败的行显示被尝试的账号
// （操作人快照里的账号，操作人标识为空）；详情用可展开行看全文。
import type { OperationLogRow } from '~~/server/utils/operation-log-service'
import { formatChinaTime } from '~/utils/china-time'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '操作日志' })

/** 动作下拉的选项：动作码与中文名是照服务端 OPERATION_ACTIONS（operation-log-service.ts）独立抄录的显示副本
 *  （页面不导入服务端代码）；服务端按同一清单校验筛选值 */
const ACTION_OPTIONS: { value: string; label: string }[] = [
  { value: 'login.success', label: '登录成功' },
  { value: 'login.failure', label: '登录失败' },
  { value: 'logout', label: '退出登录' },
  { value: 'standard.publish', label: '标准发布' },
  { value: 'archive.download', label: '批次原件下载' },
  { value: 'permission.denied', label: '权限拒绝' },
  { value: 'template.export', label: '模板导出' },
  { value: 'evidence.download', label: '证据附件下载（含预览）' }, // M2（里程碑 2，计划与执行）工单 06 接入——R21（第 21 轮）兜底补同步
  { value: 'offline.export', label: '离线导出' }, // M2（里程碑 2，计划与执行）工单 08 接入
  { value: 'offline.return', label: '离线回传' }, // M2（里程碑 2，计划与执行）工单 08 接入
]
/** 对象类型的中文名（页面不导入服务端代码的独立抄录副本；别的值照原样显示）。
 *  M2（里程碑 2，计划与执行）起对象类型扩为四类：新增 assessment（评估证据）与 offline_transfer（离线记录）——R21（第 21 轮）兜底补同步 */
const OBJECT_TYPE_NAMES: Record<string, string> = { import_batch: '批次', checklist_template: '模板', assessment: '评估', offline_transfer: '离线记录' }
const RESULT_TAGS: Record<OperationLogRow['result'], { type: 'success' | 'danger'; label: string }> = {
  success: { type: 'success', label: '成功' },
  failure: { type: 'danger', label: '失败' },
}

const items = ref<OperationLogRow[]>([])
const actors = ref<{ id: number; account: string; displayName: string }[]>([])
const total = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)

const actorFilter = ref<number | ''>('')
const actionFilter = ref('')
/** 起止日期（都是「年-月-日」，按中国时区的日历日解释）；空表示不限 */
const dateRange = ref<[string, string] | null>(null)
const page = ref(1)
const size = ref(20)

/** 请求序号：连续切换筛选时，先发出、后返回的响应不能盖掉后一次筛选的结果 */
let loadSeq = 0
async function load() {
  const query = new URLSearchParams()
  if (actorFilter.value !== '') query.set('actor', String(actorFilter.value))
  if (actionFilter.value) query.set('action', actionFilter.value)
  if (dateRange.value) {
    query.set('from', dateRange.value[0])
    query.set('to', dateRange.value[1])
  }
  query.set('page', String(page.value))
  query.set('size', String(size.value))
  const seq = ++loadSeq
  loading.value = true
  try {
    const res = await $fetch<{ total: number; items: OperationLogRow[]; actors: { id: number; account: string; displayName: string }[] }>(
      `/api/logs/operations?${query.toString()}`,
    )
    if (seq !== loadSeq) return
    items.value = res.items
    actors.value = res.actors
    total.value = res.total
    loadError.value = null
  } catch (err) {
    if (seq === loadSeq) loadError.value = errorReason(err, '操作日志加载失败，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/** 筛选变化：回到第一页再查 */
function onFilterChange() {
  page.value = 1
  load()
}
function resetFilters() {
  if (actorFilter.value === '' && actionFilter.value === '' && dateRange.value === null) {
    load() // 没有变化时当作刷新
    return
  }
  actorFilter.value = ''
  actionFilter.value = ''
  dateRange.value = null
  onFilterChange()
}

watch(size, () => {
  page.value = 1
  load()
})

/** 表格用的行：接口行加上算好的各格文本（每行只算一次——组件库表格槽位的行类型不带字段信息，沿用名册页的做法预计算） */
const rows = computed(() => items.value.map((row) => ({
  id: row.id,
  timeText: formatChinaTime(row.occurredAt),
  /** 操作人：有姓名显示姓名；登录失败（操作人标识为空、快照里只有被尝试的账号）显示被尝试的账号 */
  actorName: row.actor.displayName ?? row.actor.account ?? '',
  account: row.actor.account || '',
  // 动作中文名直接用服务端返回的 actionName（服务端已按动作清单映射；R14 规范轴建议 4——页面不再自算一份，防两处漂移）
  actionName: row.actionName,
  objectText: row.objectType
    ? `${OBJECT_TYPE_NAMES[row.objectType] ?? row.objectType}${row.objectId === null ? '' : ` #${row.objectId}`}`
    : '',
  resultTag: RESULT_TAGS[row.result],
  /** 详情一列的摘要（全文在展开行里） */
  summary: detailSummary(row),
  detailText: JSON.stringify(row.details, null, 2),
})))

/** 详情摘要：按动作取最有意义的一项（全文在展开行里） */
function detailSummary(row: OperationLogRow): string {
  const d = row.details
  switch (row.action) {
    case 'login.failure': return typeof d.reason === 'string' ? d.reason : ''
    case 'standard.publish': return `入库 ${d.itemsPublished} 条、覆盖 ${d.overwritten} 条`
    case 'archive.download': return typeof d.fileName === 'string' ? d.fileName : ''
    case 'permission.denied': return typeof d.permission === 'string' ? `被拒权限码 ${d.permission}` : ''
    default: return ''
  }
}

onMounted(load)
</script>

<template>
  <div class="oplog">
    <h2>操作日志</h2>

    <div class="filterbar">
      <div class="field">
        <label>操作人</label>
        <el-select v-model="actorFilter" clearable placeholder="全部操作人" style="width: 180px" @change="onFilterChange">
          <el-option v-for="a in actors" :key="a.id" :value="a.id" :label="`${a.displayName}（${a.account}）`" />
        </el-select>
      </div>
      <div class="field">
        <label>动作</label>
        <el-select v-model="actionFilter" clearable placeholder="全部动作" style="width: 180px" @change="onFilterChange">
          <el-option v-for="a in ACTION_OPTIONS" :key="a.value" :value="a.value" :label="a.label" />
        </el-select>
      </div>
      <div class="field">
        <label>起止日期</label>
        <el-date-picker v-model="dateRange" type="daterange" value-format="YYYY-MM-DD"
          start-placeholder="开始日期" end-placeholder="结束日期" style="width: 260px" @change="onFilterChange" />
      </div>
      <el-button @click="resetFilters">重置</el-button>
      <div class="field">
        <label>每页</label>
        <el-select v-model="size" style="width: 90px">
          <el-option :value="20" label="20 条" />
          <el-option :value="50" label="50 条" />
          <el-option :value="100" label="100 条" />
        </el-select>
      </div>
      <span class="push muted">{{ loading ? '正在加载…' : `共 ${total} 条` }}</span>
    </div>

    <div class="panel">
      <el-skeleton v-if="loading" :rows="6" animated class="pad" />
      <el-result v-else-if="loadError" icon="warning" title="操作日志加载失败" :sub-title="loadError" class="pad">
        <template #extra><el-button type="primary" @click="load">重试</el-button></template>
      </el-result>
      <template v-else>
        <el-table :data="rows" border size="small" empty-text="当前条件下没有操作日志" row-key="id">
          <el-table-column type="expand">
            <template #default="{ row }">
              <div class="detail-box">
                <div class="pane-title">详情（已脱敏，不含凭据）</div>
                <pre class="detail">{{ row.detailText }}</pre>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="时间" width="170">
            <template #default="{ row }">{{ row.timeText }}</template>
          </el-table-column>
          <el-table-column label="操作人" min-width="150">
            <template #default="{ row }">
              <!-- 登录失败的行没有操作人标识：显示被尝试的账号（快照里只有账号、没有姓名） -->
              <b v-if="row.actorName">{{ row.actorName }}</b>
              <span v-else class="muted">（空）</span>
              <span v-if="row.account && row.actorName !== row.account" class="account">（{{ row.account }}）</span>
            </template>
          </el-table-column>
          <el-table-column label="动作" width="130">
            <template #default="{ row }">{{ row.actionName }}</template>
          </el-table-column>
          <el-table-column label="对象" min-width="110">
            <template #default="{ row }">{{ row.objectText || '—' }}</template>
          </el-table-column>
          <el-table-column label="结果" width="80" align="center">
            <template #default="{ row }">
              <el-tag size="small" :type="row.resultTag.type" effect="light" disable-transitions>
                {{ row.resultTag.label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="详情摘要" min-width="220">
            <template #default="{ row }">{{ row.summary || '—' }}</template>
          </el-table-column>
        </el-table>
        <div class="pager">
          <el-pagination v-model:current-page="page" :page-size="size" :total="total"
            layout="prev, pager, next, jumper" hide-on-single-page @current-change="load" />
        </div>
      </template>
    </div>

    <p class="footnote">
      记录登录、退出、标准发布、批次原件下载与权限拒绝；模板导出随 M1（里程碑 1，检查单）工单 11 接入。
      日志脱敏，不含任何凭据；登录失败的行显示被尝试的账号与原因，展开一行可看详情全文。时间按中国时区显示。
    </p>
  </div>
</template>

<style scoped>
.pad { padding: 16px; }
.muted { color: #909399; font-size: 12px; }
.account { color: #909399; font-size: 12px; }
.detail-box { padding: 8px 0 4px 48px; }
.pane-title { font-size: 12px; color: #879ba9; margin-bottom: 4px; }
.detail { margin: 0; padding: 10px 12px; max-width: 760px; overflow: auto; font-size: 12px; line-height: 1.6; background: #f8fbfd; border: 1px solid #e4edf3; }
.pager { display: flex; justify-content: flex-end; padding: 10px 0 2px; }
.footnote { margin: 8px 0 0; color: #909399; font-size: 12px; }
</style>
