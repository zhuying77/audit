<script setup lang="ts">
// 公司资料表单（注册期公司信息、CR（符合性报告）公司资料快照共用）：按 shared/utils/company-info.ts 的字段表逐项填写，
// 取代原先手写 JSON（JavaScript 对象表示法）文本框。v-model 是一个普通对象；早先手写的其他键原样保留（只读列出）。
import { COMPANY_INFO_FIELDS, companyFieldValue, mergeCompanyForm } from '#shared/utils/company-info'

const model = defineModel<Record<string, unknown>>({ required: true })
defineProps<{ disabled?: boolean }>()

const form = reactive<Record<string, string>>({})
function load(value: Record<string, unknown>) {
  for (const f of COMPANY_INFO_FIELDS) form[f.key] = companyFieldValue(value ?? {}, f)
}
load(model.value)
// 外部整体替换（如重新打开对话框、刷新详情）时回填
watch(model, (v) => {
  const merged = mergeCompanyForm(v ?? {}, form)
  if (JSON.stringify(merged) !== JSON.stringify(v)) load(v)
})
function onInput() {
  model.value = mergeCompanyForm(model.value ?? {}, form)
}

const known = new Set(COMPANY_INFO_FIELDS.flatMap((f) => [f.key, ...(f.legacy ?? [])]))
const extras = computed(() => Object.entries(model.value ?? {}).filter(([k]) => !known.has(k)))
</script>

<template>
  <div class="company-form">
    <div v-for="f in COMPANY_INFO_FIELDS" :key="f.key" class="row">
      <span class="label">{{ f.zh }}<i v-if="f.required" class="req">*</i></span>
      <el-input v-model="form[f.key]" :placeholder="f.placeholder" :disabled="disabled" maxlength="200" @input="onInput" />
    </div>
    <p v-if="extras.length" class="muted">
      其他资料（早先录入，原样保留）：<span v-for="([k, v], i) in extras" :key="k">{{ i ? '；' : '' }}{{ k }}：{{ v }}</span>
    </p>
  </div>
</template>

<style scoped>
.company-form { width: 100%; }
.row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.label { width: 120px; flex: none; color: #606266; font-size: 13px; }
.req { color: #f56c6c; font-style: normal; margin-left: 2px; }
.muted { color: #909399; font-size: 12px; margin: 4px 0 0; }
</style>
