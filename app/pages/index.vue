<script setup lang="ts">
// 首页（工作台占位，M0（里程碑 0）工单 03）：当前用户的档案摘要与各查询页入口。
// 用户故事 8：审计员登录后能看到自己的岗位、等级与专业授权——等级与授权仅作档案展示，不绑定操作权限。
// M1（里程碑 1，检查单）工单 01 的登录门之后，未登录到不了这一页（服务端把请求重定向到登录页，应用内跳转由路由中间件改道），所以不再有「未登录」的提示。
import { storeToRefs } from 'pinia'
import { authorizedDisciplineText, todayInChina } from '~/utils/china-time'
import { useAuthStore } from '~/stores/auth'

useHead({ title: '工作台' })
const auth = useAuthStore()
const { user } = storeToRefs(auth)
/** 「授权专业」的文本：与名册页、顶栏用户卡同一套显示（过了有效期的标「已过期」） */
const disciplineText = computed(() => authorizedDisciplineText(user.value?.disciplines ?? [], todayInChina()))
</script>

<template>
  <div>
    <h2>质量审计工作台</h2>

    <el-card shadow="never" class="profile">
      <template #header><b>我的档案</b></template>
      <template v-if="user">
        <el-descriptions :column="3" border size="small">
          <el-descriptions-item label="姓名">{{ user.displayName }}</el-descriptions-item>
          <el-descriptions-item label="岗位">{{ user.jobTitle ?? '未登记' }}</el-descriptions-item>
          <el-descriptions-item label="资质等级">{{ user.grade ?? '未登记' }}</el-descriptions-item>
          <el-descriptions-item label="授权专业" :span="2">{{ disciplineText }}</el-descriptions-item>
          <el-descriptions-item label="所属单位">{{ user.organization.name }}</el-descriptions-item>
        </el-descriptions>
        <p class="muted profile-note">资质等级与专业授权仅作档案展示，不绑定操作权限。</p>
      </template>
    </el-card>

    <p class="entries">
      演示入口：
      <NuxtLink to="/items/import">标准导入</NuxtLink> ·
      <NuxtLink to="/auditors">审计员档案</NuxtLink> ·
      <NuxtLink to="/settings">参数配置</NuxtLink>
    </p>
  </div>
</template>

<style scoped>
.profile-note { margin: 10px 0 0; }
.muted { color: #909399; font-size: 12px; }
.entries { margin-top: 16px; }
</style>
