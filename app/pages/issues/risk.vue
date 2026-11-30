<script setup lang="ts">
// 整改闭环 › 风险等级评估（原型 m5（整改闭环）页签；需求 10.3 节 RISK-01—RISK-04）：只读总览。
// 5×5 矩阵按当前生效的 risk_matrix 配置逐格算等级（与入账计算同一份函数）；类别判定规则；在账问题按等级分布；
// 人工调整记录（调整前后、理由、人员与时间——RISK-02）；矩阵配置版本（RISK-03：新版本只用于后续评估，
// 既有问题保留入账时的风险快照）。单个问题的风险调整仍在确认单签认前、在问题详情里办理。
import type { RiskOverview } from '~~/server/utils/risk-overview-service'
import { errorReason } from '~/utils/error-reason'
import { formatChinaTime } from '~/utils/china-time'

useHead({ title: '风险等级评估' })

const data = ref<RiskOverview | null>(null)
const loadError = ref<string | null>(null)
onMounted(async () => {
  try {
    data.value = await $fetch<RiskOverview>('/api/issues/risk-overview')
  } catch (err) {
    loadError.value = errorReason(err, '风险总览加载失败')
  }
})

const COLOR: Record<string, string> = { green: '#67c23a', yellow: '#e6c200', orange: '#e6a23c', red: '#f56c6c' }
const levelOf = (level: number | null | undefined) => data.value?.matrix?.levels.find((l) => l.level === level) ?? null
const levelName = (level: number | null | undefined) => levelOf(level)?.name ?? (level ? `${level} 级` : '未定级')
const cellStyle = (level: number | null) => {
  const color = COLOR[levelOf(level)?.color ?? ''] ?? '#c0c4cc'
  return { background: `${color}26`, borderColor: color, color: '#303133' }
}
const CATEGORY_TEXT: Record<string, string> = { finding: '发现项', observation: '观察项' }
const fmtTime = (value: string | null | undefined) => (value ? formatChinaTime(value) : '—')
const STATUS_TEXT: Record<string, string> = { active: '当前生效', historical: '历史版本', draft: '草稿' }
</script>

<template>
  <div class="risk-page">
    <h2>风险等级评估</h2>
    <el-alert v-if="loadError" type="error" :closable="false" :title="loadError" />
    <template v-else-if="data">
      <el-alert v-if="!data.matrix" type="warning" :closable="false"
        title="没有当前生效的风险矩阵配置，无法展示矩阵（请在系统设置里启用风险矩阵配置）。" />
      <div v-else class="grid">
        <div class="card">
          <div class="card-head">
            <b>风险矩阵总览</b>
            <span class="muted">当前生效：第 {{ data.matrix.revisionNo ?? '—' }} 版<template v-if="data.matrix.effectiveAt">（{{ data.matrix.effectiveAt }} 起）</template></span>
          </div>
          <table class="matrix">
            <thead>
              <tr>
                <th>严重度 \ 可能性</th>
                <th v-for="c in data.matrix.rows[0]" :key="c.likelihood">可能性 {{ c.likelihood }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data.matrix.rows" :key="row[0]!.severity">
                <th>严重度 {{ row[0]!.severity }}</th>
                <td v-for="c in row" :key="c.likelihood" :style="cellStyle(c.level)" :title="`${c.severity} × ${c.likelihood} = ${c.value}，${levelName(c.level)}`">
                  {{ c.value }}
                </td>
              </tr>
            </tbody>
          </table>
          <div class="legend">
            <span v-for="l in data.matrix.levels" :key="l.level" class="legend-item">
              <i :style="{ background: COLOR[l.color] ?? '#c0c4cc' }" />{{ l.name }}（{{ l.min }}—{{ l.max }}）
            </span>
          </div>
          <p class="muted">风险值＝严重度 × 可能性（各 1—5 分），按区间自动定级；人工调整须写明理由，并记录调整人与时间。</p>
        </div>

        <div class="card">
          <div class="card-head"><b>类别判定规则</b></div>
          <ul class="rules">
            <li>ISM（IOSA 标准手册）强制标准不符合 → 发现项</li>
            <li>ISM（IOSA 标准手册）建议措施不符合 → 观察项</li>
            <li>风险等级独立记录，不改变上述类别（RISK-04）；观察项升级为发现项须另行决定并留痕。</li>
            <li>公司内部项与临时检查项按风险等级映射：
              <span v-for="(m, i) in data.matrix.internalAndTemporaryCategory" :key="i">
                {{ i ? '；' : '' }}{{ levelName(m.minLevel) }}<template v-if="m.maxLevel !== m.minLevel">—{{ levelName(m.maxLevel) }}</template> → {{ CATEGORY_TEXT[m.category] ?? m.category }}
              </span>
            </li>
          </ul>
          <div class="card-head" style="margin-top: 12px"><b>在账问题按当前等级分布</b></div>
          <div class="dist">
            <span v-for="d in data.distribution" :key="String(d.level)" class="dist-item" :style="cellStyle(d.level)">
              {{ levelName(d.level) }} <b>{{ d.count }}</b>
            </span>
            <span v-if="!data.distribution.length" class="muted">还没有在账问题。</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><b>人工调整记录</b><span class="muted">调整在确认单签认前、问题详情的确认单区块办理；签认后冻结</span></div>
        <el-table :data="data.adjustments" border size="small" empty-text="暂无人工调整记录">
          <el-table-column label="问题编号" width="210">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="navigateTo(`/issues?issueId=${row.issueId}`)">{{ row.number }}</el-button>
            </template>
          </el-table-column>
          <el-table-column label="计算值" width="130">
            <template #default="{ row }">{{ row.severity ?? '—' }} × {{ row.likelihood ?? '—' }} = {{ row.riskValue ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="调整前（自动）" width="110">
            <template #default="{ row }">{{ levelName(row.automaticRiskLevel) }}</template>
          </el-table-column>
          <el-table-column label="调整后" width="90">
            <template #default="{ row }"><b>{{ levelName(row.adjustedRiskLevel) }}</b></template>
          </el-table-column>
          <el-table-column label="原因" min-width="220" show-overflow-tooltip prop="reason" />
          <el-table-column label="人员 / 时间" width="200">
            <template #default="{ row }">{{ row.adjustedByName ?? '—' }} · {{ fmtTime(row.adjustedAt) }}</template>
          </el-table-column>
        </el-table>
      </div>

      <div class="card">
        <div class="card-head"><b>矩阵版本记录</b><span class="muted">新版本只用于之后的评估，已入账问题保留评估时的风险快照，不批量重算</span></div>
        <el-table :data="data.versions" border size="small" empty-text="没有风险矩阵配置版本">
          <el-table-column label="版本" width="80"><template #default="{ row }">第 {{ row.revisionNo }} 版</template></el-table-column>
          <el-table-column label="状态" width="100"><template #default="{ row }">{{ STATUS_TEXT[row.status] ?? row.status }}</template></el-table-column>
          <el-table-column label="生效日期" width="120"><template #default="{ row }">{{ row.effectiveAt ?? '—' }}</template></el-table-column>
          <el-table-column label="录入人 / 时间"><template #default="{ row }">{{ row.createdBy ?? '—' }} · {{ fmtTime(row.createdAt) }}</template></el-table-column>
        </el-table>
      </div>
    </template>
    <p v-else class="muted">正在加载…</p>
  </div>
</template>

<style scoped>
.grid { display: grid; grid-template-columns: minmax(420px, 1.2fr) minmax(320px, 1fr); gap: 12px; margin-bottom: 12px; }
.card { border: 1px solid var(--el-border-color); border-radius: 6px; padding: 12px; background: #fff; margin-bottom: 12px; }
.grid .card { margin-bottom: 0; }
.card-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; }
.matrix { border-collapse: separate; border-spacing: 4px; }
.matrix th { font-weight: normal; color: #606266; font-size: 12px; padding: 0 6px; white-space: nowrap; }
.matrix td { width: 64px; height: 40px; text-align: center; border: 1px solid; border-radius: 4px; font-weight: 600; }
.legend { display: flex; gap: 14px; margin: 8px 0; flex-wrap: wrap; font-size: 12px; }
.legend-item i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; }
.rules { margin: 0; padding-left: 18px; line-height: 1.9; font-size: 13px; }
.dist { display: flex; gap: 8px; flex-wrap: wrap; }
.dist-item { border: 1px solid; border-radius: 4px; padding: 4px 10px; font-size: 13px; }
.muted { color: #909399; font-size: 12px; }
</style>
