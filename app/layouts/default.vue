<script setup lang="ts">
// 框架壳：蓝色顶栏 + 深色窄侧栏 + 内容区（邮航蓝界面规范：设计交接第 5 节；取值对齐原型共享框架 sms-frame.css）。
// 登录页不套这个壳。顶栏右侧显示当前用户（姓名、岗位与角色）与退出入口；没有当前用户时显示「登录」入口（兜底，见模板里的说明）。
// M1（里程碑 1，检查单）工单 01 的登录门不在这个壳里：未登录的请求在服务端就被送到登录页，应用内跳转由路由中间件 app/middleware/auth.global.ts 改道，
// 所以套着这个壳的页面都是已登录之后才渲染的。
// 导航（UI（用户界面）对齐切片，分支 feat/ui-align-nav）：按原型改为三级——侧栏一级模块（线性图标、可折叠）→
// 二级菜单 → 内容区顶部页签条，右侧为「模块 / 菜单」位置提示；结构与页面映射的唯一真源是 app/utils/nav.ts。
// 菜单项对任何登录用户都显示（M1（里程碑 1）工单 02 规格「菜单访问」），唯一例外是「操作日志」按 log.operation.view 显示
// （服务端校验不依赖菜单是否显示：没有权限的人直接调日志接口 403）。尚未建设的菜单与页签保留原型位置、点击时提示。
// 已登录但没有任何角色的账号在内容区顶部看到提示条。
import { storeToRefs } from 'pinia'
import { authorizedDisciplineText, todayInChina } from '~/utils/china-time'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'
import { NAV, menuBuilt, menuEntry, resolveNav, tabNotice, type NavMenu, type NavModule, type NavTab } from '~/utils/nav'

const route = useRoute()
const auth = useAuthStore()
const { user } = storeToRefs(auth) // 模板里的当前用户：从 store 里取出来，仍是响应式的
/** 用户卡里「授权专业」的文本：与名册页、首页档案卡同一套显示（过了有效期的标「已过期」） */
const disciplineText = computed(() => authorizedDisciplineText(user.value?.disciplines ?? [], todayInChina()))

/** 角色编码 → 显示中文名：与种子（server/db/seed.ts 的 SEED_ROLES，需求说明书 4.1 节十类）一致，只作显示；
 *  出现这份清单之外的编码时照原样显示编码（数据以库为准） */
const ROLE_LABELS: Record<string, string> = {
  qa_manager: '质量审计管理人员',
  planner: '计划编制人员',
  approver: '审批人员',
  audit_lead: '审计组长',
  auditor: '审计员',
  unit_signer: '被审计单位授权签认人员',
  rectifier: '整改责任人',
  verifier: '验证人员',
  viewer: '管理层 / 查询人员',
  sys_admin: '系统管理员',
}
/** 用户卡里「角色」一行的文本：中文名顿号连接；一个角色都没有时显示「无」（含义由下方提示条说明） */
const rolesText = computed(() =>
  (user.value?.roles ?? []).map((code) => ROLE_LABELS[code] ?? code).join('、') || '无')

/** 当前登录用户可见的导航（按权限码过滤菜单项；过滤后为空的模块不显示） */
const nav = computed<NavModule[]>(() => NAV
  .map((m) => ({ ...m, menus: m.menus.filter((menu) => !menu.permission || auth.can(menu.permission)) }))
  .filter((m) => m.menus.length > 0))

/** 当前路由在导航里的位置（模块 / 菜单 / 页签）；首页等不在导航里的页面为 null */
const position = computed(() => resolveNav(route.path, route.query as Record<string, unknown>))

/** 展开的一级模块：当前所在模块随路由自动展开，其余由用户点击开合（可同时展开多个，与原型一致） */
const openModules = ref<Set<string>>(new Set())
watch(() => position.value?.module.key, (key) => {
  if (key && !openModules.value.has(key)) openModules.value = new Set([...openModules.value, key])
}, { immediate: true })

/** 侧栏收起（只留图标列，与原型页签条左端的「☰」一致） */
const collapsed = ref(false)

function toggleModule(key: string) {
  if (collapsed.value) {
    // 收起状态下点模块图标：展开侧栏并打开这个模块
    collapsed.value = false
    openModules.value = new Set([...openModules.value, key])
    return
  }
  const next = new Set(openModules.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  openModules.value = next
}

/** 进入一个页签：有页面就跳转；在别处办理的跳到实际办理的页面并提示位置；尚未建设的只提示 */
function openTab(tab: NavTab) {
  if (tab.to) {
    void navigateTo({ path: tab.to, query: tab.query })
    return
  }
  if (tab.host && route.path !== tab.host) void navigateTo(tab.host)
  ElMessage({ type: 'info', message: tabNotice(tab), duration: 5000 })
}

/** 点击二级菜单：进入它的第一个有页面的页签；整项尚未建设时提示 */
function openMenu(menu: NavMenu) {
  const entry = menuEntry(menu)
  if (entry) openTab(entry)
  else ElMessage({ type: 'info', message: tabNotice(menu.tabs[0]!), duration: 4000 })
}

const loggingOut = ref(false)
async function onCommand(command: string | number | object) {
  if (command !== 'logout' || loggingOut.value) return
  loggingOut.value = true
  try {
    await auth.logout()
    // 退出后主动去登录页（不带回跳地址：下一次登录从首页开始）
    await navigateTo('/login')
  } catch (err) {
    ElMessage.error(errorReason(err, '退出失败，请重试'))
  } finally {
    loggingOut.value = false
  }
}
</script>

<template>
  <el-container class="shell">
    <el-header class="topbar" height="44px">
      <NuxtLink to="/" class="brand">
        <BrandMark />
        <span class="appname">运行质量审计管理系统</span>
      </NuxtLink>
      <span class="demo-badge">演示</span>
      <div class="top-actions">
        <!-- 顶栏铃铛（M4（里程碑 4，报告）工单 07，PORTAL-07）：未读数徽标＋弹层（未读/全部、逐条/全部已读、直达来源）。
             只在已登录时显示（未登录的请求在服务端就被送到登录页）；放在用户卡左侧，既有布局不破 -->
        <PortalBell v-if="user" />
        <el-dropdown v-if="user" trigger="click" placement="bottom-end" @command="onCommand">
          <button type="button" class="top-user">
            <span class="user-name">{{ user.displayName }}</span>
            <span class="user-title">· {{ user.jobTitle ?? '未登记' }}</span>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <li class="user-card">
                <p><b>{{ user.displayName }}</b><span class="user-card-muted">（账号 {{ user.account }}）</span></p>
                <p>岗位：{{ user.jobTitle ?? '未登记' }}</p>
                <p>角色：{{ rolesText }}</p>
                <p>资质等级：{{ user.grade ?? '未登记' }}</p>
                <p>授权专业：{{ disciplineText }}</p>
                <p class="user-card-muted">资质等级与专业授权仅作档案展示，不绑定操作权限；操作权限来自角色绑定。</p>
              </li>
              <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <!-- 没有当前用户时的入口：登录门之后套着框架壳的页面只在已登录时渲染，这一分支平时走不到，留作兜底 -->
        <NuxtLink v-else to="/login" class="top-login">登录</NuxtLink>
      </div>
    </el-header>
    <!-- 主体容器必须允许收缩到比内容更矮：否则纵向壳里的子项默认「最小高度 = 内容高度」，会被长页面撑开而溢出壳外 -->
    <el-container class="shell-body">
      <el-aside :width="collapsed ? '52px' : '178px'" class="sidebar" :class="{ collapsed }">
        <nav class="menu">
          <div v-for="m in nav" :key="m.key" class="nav-group">
            <button type="button" class="nav-top" :class="{ current: position?.module.key === m.key }"
              :title="m.label" @click="toggleModule(m.key)">
              <NavIcon :name="m.icon" :size="14" />
              <span class="nav-label">{{ m.label }}</span>
              <span class="chevron">{{ openModules.has(m.key) ? '⌃' : '⌄' }}</span>
            </button>
            <div v-if="openModules.has(m.key) && !collapsed" class="nav-sub">
              <button v-for="menu in m.menus" :key="menu.key" type="button" class="nav-item"
                :class="{ selected: position?.menu.key === menu.key && position?.module.key === m.key, pending: !menuBuilt(menu) }"
                :title="menuBuilt(menu) ? menu.label : `${menu.label}（尚未建设）`" @click="openMenu(menu)">
                <NavIcon :name="menu.icon ?? 'book'" :size="12" />
                <span class="nav-label">{{ menu.label }}</span>
                <span v-if="!menuBuilt(menu)" class="nav-state">待建</span>
              </button>
            </div>
          </div>
        </nav>
        <div v-if="!collapsed" class="sidebar-foot">邮航 · 运行质量审计</div>
      </el-aside>
      <el-main class="workspace">
        <!-- 页签条（导航第三级）：当前二级菜单下的页签；右侧是「模块 / 菜单」位置提示。占位页签灰显，点击给出提示 -->
        <div class="tabs">
          <button type="button" class="collapse-nav" :title="collapsed ? '展开菜单' : '收起菜单'" @click="collapsed = !collapsed">☰</button>
          <template v-if="position">
            <button v-for="t in position.menu.tabs" :key="t.label" type="button" class="tab"
              :class="{ active: t === position.tab, pending: !t.to }" :title="t.to ? t.label : tabNotice(t)" @click="openTab(t)">
              {{ t.label }}<span v-if="!t.to" class="tab-state">{{ t.hint ? '在别处办理' : '待建' }}</span>
            </button>
            <span class="tab-trail">{{ position.module.label }} / <span>{{ position.menu.label }}</span></span>
          </template>
          <button v-else type="button" class="tab active">首页</button>
        </div>
        <div class="content">
          <!-- M1（里程碑 1）工单 02：已登录但没有任何角色（开发库尚未重跑种子，或这个账号本就不绑角色）时的全站提示条。
               服务端的受控接口对这种账号一律 403，这里如实说明原因与出路 -->
          <el-alert v-if="user && user.roles.length === 0" type="warning" :closable="false" class="no-role-banner"
            title="当前账号没有绑定任何角色，受权限控制的操作不可用。这个库若还没重跑种子，请重跑种子装入角色数据。" />
          <NuxtPage />
        </div>
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.shell { height: 100vh; }
.shell-body { min-height: 0; }
.topbar {
  display: flex; align-items: center; gap: 10px; padding: 0 15px;
  color: #fff;
  background: linear-gradient(100deg, #001923 0, #004777 31%, #087faa 100%);
  border-bottom: 3px solid #00a0bf;
}
.brand { display: flex; align-items: center; gap: 8px; color: #fff; text-decoration: none; }
.appname { font-size: 16px; font-weight: 600; letter-spacing: 0.5px; }
.brandmark { flex: none; color: #dce634; }
.demo-badge {
  flex: none; padding: 0 4px; font-size: 10px; line-height: 16px;
  color: #bcd7e6; border: 1px solid #6d9cb6; border-radius: 2px;
}
.top-actions { margin-left: auto; display: flex; align-items: center; }
.top-user {
  display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px;
  border: 0; border-radius: 4px; background: transparent; color: #fff; font-size: 13px; cursor: pointer;
}
.top-user:hover, .top-login:hover { background: rgba(255, 255, 255, 0.08); }
.top-login {
  display: flex; align-items: center; height: 30px; padding: 0 9px;
  border-radius: 4px; color: #fff; font-size: 13px; text-decoration: none;
}
.user-title { font-size: 12px; color: #cfe6f2; }
.user-card { padding: 12px 16px; list-style: none; font-size: 13px; line-height: 1.9; white-space: nowrap; }
.user-card p { margin: 0; }
.user-card-muted { color: #909399; font-size: 12px; }
.sidebar {
  display: flex; flex-direction: column; background: var(--audit-nav); color: #e4eff5;
  overflow-x: hidden; overflow-y: auto; transition: width 0.15s;
}
.menu { flex: none; }
.nav-group { border-bottom: 1px solid rgba(255, 255, 255, 0.03); }
.nav-top {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 40px; padding: 0 12px;
  border: 0; background: none; color: #e7f0f6; font-size: 12px; text-align: left; cursor: pointer;
}
.nav-top:hover { background: #10344d; }
.nav-top.current { background: #062738; color: #fff; }
.nav-top .chevron { margin-left: auto; color: #91a9b8; font-size: 11px; }
.nav-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-sub { padding: 3px 0 5px; background: #0d2e46; }
.nav-item {
  display: flex; align-items: center; gap: 6px; width: 100%; height: 34px; padding: 0 10px 0 26px;
  border: 0; border-left: 3px solid transparent; background: transparent;
  color: #e1edf5; font-size: 12px; text-align: left; cursor: pointer;
}
.nav-item:hover { background: var(--audit-nav-hover); color: #fff; }
.nav-item.selected { background: var(--audit-nav-selected); border-left-color: #17b8dd; color: #fff; }
.nav-item.pending { color: #8fa6b4; }
.nav-item .nav-icon { opacity: 0.9; }
.nav-state { flex: none; margin-left: auto; font-size: 9px; color: #758e9c; }
.sidebar-foot { padding: 18px 15px; color: #607d8f; font-size: 10px; }
.sidebar.collapsed .nav-top { justify-content: center; padding: 0; }
.sidebar.collapsed .nav-top .nav-label, .sidebar.collapsed .nav-top .chevron { display: none; }
/* 内容区：页签条固定在顶，下面的内容区独立滚动（页面里「占满内容区」的写法照旧以 .content 为容器） */
.workspace { display: flex; flex-direction: column; min-height: 0; padding: 0; background: #edf2f6; }
.tabs {
  flex: none; display: flex; align-items: stretch; gap: 1px; height: 41px; padding: 0 12px;
  background: #fff; border-bottom: 1px solid #dae3ea;
}
.collapse-nav { width: 30px; margin-right: 4px; border: 0; background: none; color: #8595a2; cursor: pointer; }
.tab {
  display: inline-flex; align-items: center; gap: 6px; padding: 0 20px;
  border: 0; border-bottom: 2px solid transparent; background: #fff;
  color: #475a68; font-size: 12px; white-space: nowrap; cursor: pointer;
}
.tab:hover { background: #f0f6fa; }
.tab.active { background: #e7f0f6; color: #005a8e; border-bottom-color: #00649c; }
.tab.pending { color: #9aabb6; }
.tab-state {
  padding: 0 4px; border: 1px solid #dfe7ed; border-radius: 2px;
  font-size: 10px; line-height: 15px; color: #9aabb6;
}
.tab-trail { margin-left: auto; align-self: center; padding-right: 8px; color: #99a7b1; font-size: 10px; white-space: nowrap; }
.tab-trail span { color: #586f7e; }
.content { flex: 1; min-height: 0; overflow: auto; padding: 12px; }
.no-role-banner { margin-bottom: 8px; }
@media (max-width: 1400px) { .tab-trail { display: none; } }
</style>
