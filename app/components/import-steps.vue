<script setup lang="ts">
// 标准导入流程的步骤条，供导入页与校核工作台共用。
// 步骤号为 1 起算；组件内部换算成从 0 起算的索引。
defineProps<{ step: number }>()
</script>

<template>
  <el-steps :active="step - 1" finish-status="success" class="import-steps">
    <el-step title="① 受控导入" description="上传 Word 分册（.docx）" />
    <el-step title="② 解析预览" description="摘要与逐条核对" />
    <el-step title="③ 人工校核" description="对照原文修正、处置残余、确认" />
    <el-step title="④ 发布入库" description="知悉残余后事务入库，按子部分汇总分组" />
  </el-steps>
</template>

<style scoped>
.import-steps { margin-bottom: 24px; }
</style>
