<script setup lang="ts">
// 成熟度评估编辑器：期望结果、适用性考虑、三档判据（档名 + 判据清单）
import type { MaturityForm, TierForm } from '~/utils/review-form'

const props = defineProps<{ modelValue: MaturityForm | null }>()
const emit = defineEmits<{ 'update:modelValue': [value: MaturityForm | null] }>()

const newTier = (): TierForm => ({ level: '', items: [] })

function addTier() {
  const next: TierForm[] = [...(props.modelValue?.tiers ?? []), newTier()]
  emit('update:modelValue', { ...(props.modelValue ?? { desired: '', suitability: '' }), tiers: next })
}
function removeTier(index: number) {
  const tiers = [...(props.modelValue?.tiers ?? [])]
  tiers.splice(index, 1)
  emit('update:modelValue', { ...(props.modelValue ?? { desired: '', suitability: '' }), tiers })
}
</script>

<template>
  <div v-if="modelValue" class="maturity-editor">
    <div class="field">
      <label>期望结果</label>
      <el-input v-model="modelValue.desired" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" class="en" />
    </div>
    <div class="field">
      <label>适用性考虑</label>
      <el-input v-model="modelValue.suitability" type="textarea" :autosize="{ minRows: 2, maxRows: 6 }" class="en" />
    </div>

    <div class="field">
      <label>
        三档判据
        <el-button size="small" link type="primary" @click="addTier">添加一档</el-button>
      </label>
      <p v-if="!modelValue.tiers.length" class="muted">暂无判据档。</p>
      <div v-for="(tier, ti) in modelValue.tiers" :key="ti" class="tier">
        <div class="tier-head">
          <el-input v-model="tier.level" placeholder="档名，如 Established" class="tier-name en" />
          <el-button size="small" link type="danger" @click="removeTier(ti)">删除这一档</el-button>
        </div>
        <div v-for="(item, ii) in tier.items" :key="ii" class="criterion">
          <el-input v-model="item.seq" placeholder="序号" class="seq en" />
          <el-input v-model="item.text" type="textarea" :autosize="{ minRows: 1, maxRows: 5 }" class="en" />
          <el-button size="small" link type="danger" @click="tier.items.splice(ii, 1)">删除</el-button>
        </div>
        <el-button size="small" link type="primary" @click="tier.items.push({ seq: `C${tier.items.length + 1}`, text: '' })">添加一条判据</el-button>
      </div>
    </div>
  </div>
  <div v-else class="maturity-editor">
    <p class="muted">本条款当前没有成熟度评估内容。</p>
    <el-button size="small" @click="emit('update:modelValue', { desired: '', suitability: '', tiers: [] })">添加成熟度评估</el-button>
  </div>
</template>

<style scoped>
.maturity-editor { display: flex; flex-direction: column; gap: 12px; }
.field label { display: block; font-size: 12px; color: #909399; margin-bottom: 4px; }
.tier { border: 1px solid var(--el-border-color-lighter); border-radius: 4px; padding: 8px; }
.tier-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.tier-name { flex: 1; }
.criterion { display: flex; align-items: flex-start; gap: 6px; margin-bottom: 6px; }
.seq { width: 64px; flex: none; }
.en { font-family: 'Helvetica Neue', Arial, sans-serif; }
.muted { color: #909399; font-size: 12px; }
</style>
