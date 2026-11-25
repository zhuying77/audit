<script lang="ts">
/**
 * 检查项编辑器的检查项模型（M1（里程碑 1，检查单）工单 08）：工单 07 的读写形状＋显示字段。
 * - 已有项的 itemKey 原样保留（保存时带给服务端沿用）；新加的自定义项为空（键由服务端分配），
 *   新加的标准项由条款选择器给 S:<条款编号>；
 * - displayNo 与 content 是显示字段：读接口读回时带入，新加的标准项由选择器带入，自定义项暂无编号（保存后产生）；
 * - 工单 10（检查单模板）的模板编辑直接复用本组件与这个形状。
 */
export interface ChecklistEditorItem {
  itemKey: string | null
  sourceType: 'standard' | 'internal'
  /** 标准项引用的条款库行标识；自定义项为空 */
  standardItemId: number | null
  /** 检查项显示编号：标准项＝条款编号，自定义项＝CUS（自定义）-<序号>；新加的自定义项暂无 */
  displayNo: string | null
  /** 标准项的显示信息（英文原文、性质、标记）；自定义项为空 */
  content: { textEn: string; nature: string; markers: string[] } | null
  requirementText: string | null
  requirementTextEn: string | null
  checkInstruction: string | null
}
</script>

<script setup lang="ts">
// 检查项编辑器（M1（里程碑 1，检查单）工单 08）：工具条（从事项库引用、添加自定义检查项、共几项）
// ＋检查项表格（序号、检查项编号、来源、检查内容、性质、检查说明、操作）。
// 契约（票面验收第 7 条）：只维护一份检查项数组并对外发出变更（update:modelValue），不带保存逻辑——
// 保存由页面调工单 07 的接口。只读时隐藏全部编辑控件（审批中、生效、历史版本与无权限的人看到只读表）。
// 检查说明用小对话框编辑；自定义项的中文正文（必填）与英文正文（可选）在行内编辑。
import type { StandardClausePick } from '~~/app/components/standard-item-picker.vue'
import { natureTag } from '~/utils/standard-labels'

const props = defineProps<{
  modelValue: ChecklistEditorItem[]
  /** 只读：隐藏编辑控件（工单 08 验收第 1 条） */
  readonly?: boolean
  /** 已引用的标准版本；为空表示还没引用——锁定后「从事项库引用」只能继续选这一版（验收第 2 条） */
  lockedStandardVersion?: string
}>()

const emit = defineEmits<{ 'update:modelValue': [items: ChecklistEditorItem[]] }>()

/** 条款选择器的开关由编辑器内部管理（工具条按钮在这里） */
const pickerOpen = ref(false)
/** 本次编辑会话里新锁定的标准版本（父组件给的 lockedStandardVersion 为空时，首次从选择器引用后锁定） */
const pickedVersion = ref('')
watch(() => props.lockedStandardVersion, (value) => { if (value) pickedVersion.value = '' })

/** 对外发变更：总是给一份新数组，父组件持有唯一事实 */
function replace(list: ChecklistEditorItem[]) {
  emit('update:modelValue', [...list])
}

/** 添加自定义检查项：中文正文待填（保存前必填，服务端校验），键与显示编号由服务端分配 */
function addCustom() {
  replace([...props.modelValue, {
    itemKey: null, sourceType: 'internal', standardItemId: null, displayNo: null, content: null,
    requirementText: '', requirementTextEn: '', checkInstruction: '',
  }])
}

/** 条款选择器确认：把选中的条款追加到数组末尾（键 S:<条款编号>、带上条款标识）；
 *  还没锁版本时，本次引用的版本随即锁定（只能继续选同一版本，D16） */
function appendClauses(rows: StandardClausePick[]) {
  if (!props.lockedStandardVersion && !pickedVersion.value && rows[0]) pickedVersion.value = rows[0].versionCode
  replace([...props.modelValue, ...rows.map((row) => ({
    itemKey: `S:${row.code}`,
    sourceType: 'standard' as const,
    standardItemId: row.standardItemId,
    displayNo: row.code,
    content: { textEn: row.textEn, nature: row.nature, markers: row.markers },
    requirementText: null,
    requirementTextEn: null,
    checkInstruction: '',
  }))])
}

/** 上移 / 下移：调整顺序（不做拖拽，票面「不做」节） */
function move(index: number, delta: -1 | 1) {
  const target = index + delta
  if (target < 0 || target >= props.modelValue.length) return
  const list = [...props.modelValue]
  const [row] = list.splice(index, 1)
  list.splice(target, 0, row!)
  replace(list)
}

/** 移除一项 */
function removeAt(index: number) {
  const list = [...props.modelValue]
  list.splice(index, 1)
  replace(list)
}

/** 检查说明的小对话框（编辑一份草稿，确认才写回数组） */
const instructionOpen = ref(false)
const instructionIndex = ref(-1)
const instructionDraft = ref('')
function editInstruction(index: number) {
  instructionIndex.value = index
  instructionDraft.value = props.modelValue[index]?.checkInstruction ?? ''
  instructionOpen.value = true
}
function saveInstruction() {
  const list = [...props.modelValue]
  const row = list[instructionIndex.value]
  if (row) list[instructionIndex.value] = { ...row, checkInstruction: instructionDraft.value }
  replace(list)
  instructionOpen.value = false
}

/** 检查内容：自定义项行内编辑（中文必填、英文可选）；标准项只读显示英文原文 */
const contentText = (row: ChecklistEditorItem) =>
  row.sourceType === 'internal' ? (row.requirementText || '') : (row.content?.textEn ?? '')

/** 性质的标签样式（标准项才有） */
const natureOf = (row: ChecklistEditorItem) => natureTag(row.content?.nature ?? '')

/** 已引用的标准版本：页面给的就锁它；否则用本会话首次引用锁定的版本（都为空＝还没引用，版本可自选） */
const lockedVersion = computed(() => props.lockedStandardVersion || pickedVersion.value)
</script>

<template>
  <div class="item-editor">
    <div v-if="!readonly" class="toolbar">
      <el-button type="primary" plain @click="pickerOpen = true">从事项库引用</el-button>
      <el-button type="primary" plain @click="addCustom">添加自定义检查项</el-button>
      <span class="muted">
        共 {{ modelValue.length }} 项
        <template v-if="lockedVersion">；已引用标准版本 {{ lockedVersion }}，只能继续选同一版本的条款</template>
        <template v-else-if="modelValue.some((i) => i.sourceType === 'standard')">；标准版本在首次引用后锁定</template>
      </span>
    </div>
    <div v-else class="toolbar"><span class="muted">共 {{ modelValue.length }} 项（只读）</span></div>

    <el-table :data="modelValue" border size="small" empty-text="还没有检查项">
      <el-table-column label="序号" width="56" type="index" />
      <el-table-column label="检查项编号" width="130">
        <template #default="{ $index }">
          <span :class="{ custom: modelValue[$index]?.sourceType === 'internal' }">
            {{ modelValue[$index]?.displayNo ?? (modelValue[$index]?.sourceType === 'internal' ? '待保存分配' : '—') }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="来源" width="90">
        <template #default="{ $index }">
          <el-tag size="small" :type="modelValue[$index]?.sourceType === 'internal' ? 'warning' : 'info'">
            {{ modelValue[$index]?.sourceType === 'internal' ? '自定义' : '标准条款' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="检查内容" min-width="340">
        <template #default="{ $index }">
          <template v-if="modelValue[$index]?.sourceType === 'internal' && !readonly">
            <el-input v-model="modelValue[$index]!.requirementText" type="textarea" autosize
              placeholder="中文正文（必填）" class="cell-input" />
            <el-input v-model="modelValue[$index]!.requirementTextEn" type="textarea" autosize
              placeholder="英文正文（可选）" class="cell-input en" />
          </template>
          <span v-else class="pre">{{ contentText(modelValue[$index]!) || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="性质" width="76">
        <template #default="{ $index }">
          <el-tag v-if="modelValue[$index]?.content" size="small" :type="natureOf(modelValue[$index]!).type">
            {{ natureOf(modelValue[$index]!).label }}
          </el-tag>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="检查说明" min-width="180" show-overflow-tooltip>
        <template #default="{ $index }">{{ modelValue[$index]?.checkInstruction || '—' }}</template>
      </el-table-column>
      <el-table-column v-if="!readonly" label="操作" width="220" fixed="right">
        <template #default="{ $index }">
          <el-button link type="primary" :disabled="$index === 0" @click="move($index, -1)">上移</el-button>
          <el-button link type="primary" :disabled="$index === modelValue.length - 1" @click="move($index, 1)">下移</el-button>
          <el-button link type="primary" @click="editInstruction($index)">检查说明</el-button>
          <el-button link type="danger" @click="removeAt($index)">移除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 检查说明小对话框（行内弹层的一种；确认才写回数组） -->
    <el-dialog v-model="instructionOpen" width="520px" title="编辑检查说明" :close-on-click-modal="false">
      <el-input v-model="instructionDraft" type="textarea" :rows="4" maxlength="1000"
        show-word-limit placeholder="检查说明（可选，1000 字以内）" />
      <template #footer>
        <el-button @click="instructionOpen = false">取消</el-button>
        <el-button type="primary" @click="saveInstruction">确定</el-button>
      </template>
    </el-dialog>

    <!-- 条款选择器（确认时把选中的条款追加到数组末尾） -->
    <StandardItemPicker v-model:visible="pickerOpen" :locked-standard-version="lockedVersion"
      :existing-ids="modelValue.filter((i) => i.sourceType === 'standard' && i.standardItemId !== null).map((i) => i.standardItemId!)"
      @confirm="appendClauses" />
  </div>
</template>

<style scoped>
.toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; flex-wrap: wrap; }
.muted { color: #909399; font-size: 12px; }
.custom { color: #b88230; }
.pre { white-space: pre-line; }
.cell-input { margin-bottom: 4px; }
.cell-input.en :deep(textarea) { font-family: Consolas, monospace; }
</style>
