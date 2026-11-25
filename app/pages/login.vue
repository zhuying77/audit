<script setup lang="ts">
// 演示登录（M0（里程碑 0）工单 03）：假登录，无密码——在种子账号里选中一个即建立会话。
// 依据是规格（.scratch/foundation-m0/spec.md「演示登录」：登录页列出种子账号，选中即建立会话，无密码）。
// 它与架构决策记录第 1 号「假登录（选角色即进）」相对应：决策记录定的是用假登录替代真实登录、选一个身份即进；
// 规格把它落为选择演示账号（角色绑定随 M1（里程碑 1）工单 02 装入种子，登录即取得角色与权限）。
// 本页不套框架壳（没有导航，也还没有当前用户）。M1（里程碑 1）工单 01 的登录门之后，它是未登录时唯一能到的页面：
// 进来时地址上带着回跳地址（?redirect=原地址）。登录成功后登录页自己不做跳转，由 app.vue 统一处理——
// 去回跳地址（必须是站内相对路径：以 / 开头、第二个字符不是 / 或 \，否则回首页；见 app/utils/login-redirect.ts），没有回跳地址去首页。
import type { AccountOption } from '~~/server/utils/user-service'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'

definePageMeta({ layout: false })
useHead({ title: '演示登录' })

const auth = useAuthStore()
const accounts = ref<AccountOption[]>([])
const loading = ref(true)
const loadError = ref<string | null>(null)
/** 正在登录的账号：登录期间按钮全部禁用，避免连点两次 */
const pending = ref<string | null>(null)

async function loadAccounts() {
  loading.value = true
  loadError.value = null
  try {
    const res = await $fetch<{ items: AccountOption[] }>('/api/auth/accounts')
    accounts.value = res.items
  } catch (err) {
    loadError.value = errorReason(err, '账号清单加载失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

async function pick(account: string) {
  if (pending.value) return
  pending.value = account
  try {
    await auth.login(account)
  } catch (err) {
    ElMessage.error(errorReason(err, '登录失败，请重试'))
  } finally {
    pending.value = null
  }
}

onMounted(loadAccounts)
</script>

<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-brand">
        <BrandMark :size="28" />
        <h1>运行质量审计管理系统</h1>
      </div>
      <p class="login-sub">演示登录：选择一个账号即可进入，无需密码。</p>
      <el-alert type="info" :closable="false" show-icon class="login-note"
        title="审计员账号取自符合性报告（CR）样例第 3 页名册，只作演示账号，不代表本人登录；「演示管理员」不代表真实人员。" />

      <el-skeleton v-if="loading" :rows="4" animated class="login-body" />
      <el-result v-else-if="loadError" icon="warning" title="账号清单加载失败" :sub-title="loadError" class="login-body">
        <template #extra><el-button type="primary" @click="loadAccounts">重试</el-button></template>
      </el-result>
      <el-empty v-else-if="!accounts.length" class="login-body" description="这个库里还没有演示账号（种子数据未装入）" />
      <template v-else>
        <p class="login-count">共 {{ accounts.length }} 个账号，点击即登录</p>
        <div class="account-grid">
          <button v-for="a in accounts" :key="a.account" type="button" class="account"
            :disabled="!!pending" @click="pick(a.account)">
            <span class="account-name">{{ a.displayName }}</span>
            <span class="account-title">{{ a.jobTitle ?? '未登记' }}</span>
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh; display: flex; align-items: center; justify-content: center;
  padding: 24px; box-sizing: border-box;
  background: linear-gradient(160deg, #eaf3f9 0, #f5f7fa 60%);
}
.login-card {
  width: 100%; max-width: 780px; padding: 32px 36px 28px; box-sizing: border-box;
  background: #fff; border: 1px solid var(--audit-line); border-radius: 4px;
  box-shadow: 0 4px 18px rgba(0, 25, 43, 0.08);
}
.login-brand { display: flex; align-items: center; gap: 10px; color: #23516f; }
.login-brand h1 { margin: 0; font-size: 20px; font-weight: 600; color: #23516f; }
.brandmark { flex: none; color: var(--el-color-primary); }
.login-sub { margin: 8px 0 16px; color: #606266; font-size: 13px; }
.login-note { margin-bottom: 16px; }
.login-body { padding: 8px 0; }
.login-count { margin: 0 0 10px; color: #909399; font-size: 12px; }
.account-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.account {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  min-height: 54px; padding: 8px 12px; text-align: left; cursor: pointer;
  border: 1px solid var(--audit-line); border-radius: 3px; background: #fff; color: #303133;
}
.account:hover { border-color: var(--el-color-primary); background: #f0f7ff; }
.account:disabled { cursor: default; opacity: 0.7; }
.account-name { font-size: 14px; font-weight: 600; }
.account-title { font-size: 12px; color: #909399; }
@media (max-width: 640px) {
  .login-card { padding: 24px 18px; }
  .account-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
