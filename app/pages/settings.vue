<script setup lang="ts">
// 参数配置·配置版本（M0 工单 03）：各类配置的全部版本只读列表，标明各编码当前生效的版本。
// 只读：没有新增、修改、启停入口（规格「Out of Scope（不在本切片范围）」）。取值照库里的内容原样展示，不解释、不换算。
import type { SettingVersion } from '~~/server/utils/setting-service'
import { errorReason } from '~/utils/error-reason'

useHead({ title: '参数配置' })

const items = ref<SettingVersion[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)

async function load() {
  loading.value = true
  loadError.value = null
  try {
    const res = await $fetch<{ items: SettingVersion[] }>('/api/settings')
    items.value = res.items
  } catch (err) {
    loadError.value = errorReason(err, '配置版本加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

const codes = computed(() => [...new Set(items.value.map((s) => s.code))])
const codesWithActive = computed(() =>
  codes.value.filter((code) => items.value.some((s) => s.code === code && s.status === 'active')))

const STATUS: Record<SettingVersion['status'], { type: 'success' | 'info'; effect: 'light' | 'plain'; label: string }> = {
  active: { type: 'success', effect: 'light', label: '当前生效' },
  draft: { type: 'info', effect: 'plain', label: '草稿' },
  historical: { type: 'info', effect: 'plain', label: '历史版本' },
}
/** 零时区时间串按中国时区（东八区）展示——设计文档第 5 节：界面按中国时区展示。没有时区标记的串照原样显示 */
const fmtTime = (t: string) => {
  const ms = t.endsWith('Z') ? Date.parse(t) : Number.NaN
  if (Number.isNaN(ms)) return t.slice(0, 19).replace('T', ' ')
  return new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}
/** 表格用的行：配置版本加上算好的状态标签、取值文本与录入时间（每行只算一次） */
const rows = computed(() => items.value.map((s) => ({
  ...s,
  statusTag: STATUS[s.status],
  valueText: JSON.stringify(s.value, null, 2),
  createdAtText: fmtTime(s.createdAt),
})))
const rowClass = ({ row }: { row: { status: string } }) => (row.status === 'active' ? 'row-active' : '')

onMounted(load)
</script>

<template>
  <div class="settings">
    <h2>参数配置</h2>

    <div class="filterbar">
      <span class="readonly">只读</span>
      <span v-if="!loading && !loadError" class="muted">
        共 {{ codes.length }} 个配置编码、{{ items.length }} 个版本，其中 {{ codesWithActive.length }} 个编码有当前生效版本。
        库里的取值是演示默认值，正式值由公司维护。
      </span>
    </div>

    <div class="panel">
      <el-skeleton v-if="loading" :rows="6" animated class="pad" />
      <el-result v-else-if="loadError" icon="warning" title="配置版本加载失败" :sub-title="loadError" class="pad">
        <template #extra><el-button type="primary" @click="load">重试</el-button></template>
      </el-result>
      <el-table v-else :data="rows" border size="small" :row-class-name="rowClass"
        empty-text="这个库里还没有配置版本（种子数据未装入）">
        <el-table-column type="expand">
          <template #default="{ row }">
            <div class="value-box">
              <div class="pane-title">取值 JSON（JavaScript 对象表示法）· 修订号 {{ row.revisionNo }}，照库里的内容原样展示</div>
              <pre class="value">{{ row.valueText }}</pre>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="配置" min-width="130">
          <template #default="{ row }"><b>{{ row.name }}</b></template>
        </el-table-column>
        <el-table-column prop="code" label="编码" min-width="190" />
        <el-table-column prop="revisionNo" label="修订号" width="90" align="center" />
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="row.statusTag.type" :effect="row.statusTag.effect" disable-transitions>
              {{ row.statusTag.label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="生效日期" width="120">
          <template #default="{ row }">{{ row.effectiveAt ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="录入人" width="130">
          <template #default="{ row }">{{ row.createdBy ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="录入时间" width="170">
          <template #default="{ row }">{{ row.createdAtText }}</template>
        </el-table-column>
      </el-table>
    </div>

    <p class="footnote">
      展开一行可以查看该版本的取值。同一个编码在同一时刻最多只有一个「当前生效」版本（库里有唯一约束保证）；
      已采用的配置保留历史版本，不删除。
    </p>
  </div>
</template>

<style scoped>
.readonly {
  padding: 0 5px; font-size: 12px; line-height: 18px;
  color: #879ba9; border: 1px solid #d9e4eb; background: #f8fbfd; border-radius: 2px;
}
.muted { color: #909399; font-size: 12px; }
.pad { padding: 16px; }
.value-box { padding: 8px 0 4px 48px; }
.value { margin: 0; padding: 10px 12px; max-width: 760px; overflow: auto; font-size: 12px; line-height: 1.6; background: #f8fbfd; border: 1px solid #e4edf3; }
.footnote { margin: 8px 0 0; color: #909399; font-size: 12px; }
/* 当前生效的行加一层浅底色（表格单元格是组件库内部的元素，要穿透作用域） */
:deep(.row-active td.el-table__cell) { background: #f4fbf7; }
</style>
