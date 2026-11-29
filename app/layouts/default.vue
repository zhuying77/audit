<script setup lang="ts">
// 框架壳：蓝色顶栏 + 深色窄侧栏 + 内容区（邮航蓝界面规范：设计交接第 5 节；取值对齐原型共享框架 sms-frame.css）。
// 登录页不套这个壳。顶栏右侧显示当前用户（姓名、岗位与角色）与退出入口；没有当前用户时显示「登录」入口（兜底，见模板里的说明）。
// M1（里程碑 1，检查单）工单 01 的登录门不在这个壳里：未登录的请求在服务端就被送到登录页，应用内跳转由路由中间件 app/middleware/auth.global.ts 改道，
// 所以套着这个壳的页面都是已登录之后才渲染的。侧栏按真实功能组织，只列已经有的页面；
// M1（里程碑 1）工单 02 起，侧栏的菜单项对任何登录用户都显示（规格「菜单访问」：受权限控制的只是页面内的操作入口）；
// 工单 05 加的「操作日志」是唯一例外——按 log.operation.view 显示，见下方 menus 的注释。
// 已登录但没有任何角色的账号在内容区顶部看到提示条。
import { storeToRefs } from 'pinia'
import { authorizedDisciplineText, todayInChina } from '~/utils/china-time'
import { errorReason } from '~/utils/error-reason'
import { useAuthStore } from '~/stores/auth'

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

/** 侧栏菜单（规格「菜单访问」一节）：M1（里程碑 1，检查单）工单 05 起按权限显示的只有「操作日志」——
 *  需 log.operation.view（种子只绑给系统管理员），没有的人不显示这一项；其余菜单项对任何登录用户都显示。
 *  服务端校验不依赖菜单是否显示：没有权限的人直接调日志接口 403 */
const menus = computed<{ label: string; children: { label: string; to: string }[] }[]>(() => [
  {
    label: '审计事项管理',
    children: [
      { label: '标准导入', to: '/items/import' },
      { label: '事项清单', to: '/items' },
      { label: '标准检查单', to: '/items/checklists' },
      { label: '自制检查单', to: '/items/custom-checklists' }, // M1（里程碑 1，检查单）工单 07
      { label: '检查单模板', to: '/items/checklist-templates' }, // 原 M1（里程碑 1，检查单）工单 10—11，按 process-001 移入 M2（里程碑 2，计划与执行）首单元
    ],
  },
  { label: '审计计划管理', children: [{ label: '年度审计计划', to: '/plans/annual' }, { label: '月度执行计划', to: '/plans/monthly' }, { label: '计划执行跟踪', to: '/plans/tracking' }] }, // M2（里程碑 2，计划与执行）工单 01、02、04 与工单 09；登录即可（只读），编制、提交、发布、排期、分工、转单、下发与撤回、催办需 plan.write，审批动作需 plan.approve
  { label: '审计检查实施', children: [{ label: '待实施检查单', to: '/execution/pending' }, { label: '已实施检查单', to: '/execution/submitted' }] }, // M2（里程碑 2，计划与执行）工单 05、07：登录即可（按负责人/分工/任务成员过滤，持 plan.write 者全量），填写按分工、提交按负责人、复核按任务组长校验
  {
    label: '整改闭环', // M3（里程碑 3，整改闭环）工单 01 起：登录即可（只读全量），撤销/观察项处置/催办/SMS（安全管理体系）推送需 ledger.manage，页面内其余按钮按各权限码显示（规格「权限与菜单」）；其余菜单项随工单 06、07 各自加入
    children: [
      { label: '不符合项台账', to: '/issues' },
      { label: '整改办理', to: '/issues/rectify' }, // 工单 03：登录即可（只读）；延期申请按 rectify.execute、延期审批按 rectify.approve 显示（根因/措施区块随工单 04、05 点亮）
      { label: '整改验证', to: '/issues/verification' }, // 工单 06：登录即可（只读）；验证办理按 rectify.verify 显示（默认带出原发现审计员——D5）
      { label: '整改预警', to: '/issues/alerts' }, // 工单 07：登录即可（只读——打开即现算分级并同步站内通知）；催办按 ledger.manage 显示
    ],
  },
  {
    label: '符合性报告', // M4（里程碑 4，报告）工单 01 起：一级菜单名按 RULE-08 已确认口径
    children: [
      { label: 'CR（符合性报告）管理', to: '/reports/cr' }, // 工单 01 先落注册期维护区块＋CR（符合性报告）列表空态（CR（符合性报告）本体是工单 03）；注册期维护需 report.template.manage，汇编/编辑/定稿随工单 03/04 接入
      { label: '报告模板', to: '/reports/templates' }, // 工单 01：登录即可（只读）；管理（新建/修订/发布/停用/导入导出）需 report.template.manage
      { label: '输出参数配置', to: '/reports/output' }, // 工单 01：登录即可（只读）；修改需 report.template.manage（D8——写新修订号＋config.update 留痕）
      { label: '审计报告管理', to: '/reports/ar' }, // 工单 05（一级菜单第四项——派发说明的落位；规格「权限与菜单」表按 CR（符合性报告）／AR（审计报告）／模板／输出参数列行）：任务审计报告台账——登录即可（只读）；起草与提交审核需 report.write（或任务组长——任务角色，D6）；审核与办结需 report.review
    ],
  },
  {
    label: '质量审计门户', // M4（里程碑 4，报告）工单 07 起（工单 01 留的落位）：登录即可（按本人过滤——自己的待办/已办/通知）；工单 08 加「数据分析看板」第三项——登录即可（只读），明细导出需 report.export（按钮显隐，服务端另有 403 闸）
    children: [
      { label: '我的工作台', to: '/portal/workbench' },
      { label: '通知中心', to: '/portal/notifications' },
      { label: '数据分析看板', to: '/portal/analysis' }, // M4（里程碑 4，报告）工单 08：四页签分析（趋势/TOP10（前十）/关闭天数/覆盖率）＋下钻明细＋导出
    ],
  },
  { label: '审计员资质管理', children: [{ label: '审计员档案', to: '/auditors' }] },
  {
    label: '系统管理',
    children: auth.can('log.operation.view')
      ? [{ label: '参数配置', to: '/settings' }, { label: '操作日志', to: '/operation-logs' }]
      : [{ label: '参数配置', to: '/settings' }],
  },
])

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
      <el-aside width="178px" class="sidebar">
        <nav class="menu">
          <template v-for="m in menus" :key="m.label">
            <div class="menu-group">{{ m.label }}</div>
            <NuxtLink v-for="c in m.children" :key="c.to" :to="c.to" class="menu-item"
              :class="{ selected: route.path === c.to }">
              {{ c.label }}
            </NuxtLink>
          </template>
        </nav>
      </el-aside>
      <el-main class="content">
        <!-- M1（里程碑 1）工单 02：已登录但没有任何角色（开发库尚未重跑种子，或这个账号本就不绑角色）时的全站提示条。
             服务端的受控接口对这种账号一律 403，这里如实说明原因与出路 -->
        <el-alert v-if="user && user.roles.length === 0" type="warning" :closable="false" class="no-role-banner"
          title="当前账号没有绑定任何角色，受权限控制的操作不可用。这个库若还没重跑种子，请重跑种子装入角色数据。" />
        <NuxtPage />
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
.sidebar { display: flex; flex-direction: column; background: var(--audit-nav); overflow-x: hidden; }
.menu { padding-bottom: 12px; }
.menu-group { padding: 12px 15px 4px; font-size: 12px; color: #91a9b8; }
.menu-item {
  display: flex; align-items: center; height: 34px; padding: 0 13px 0 15px;
  border-left: 3px solid transparent;
  color: #e1edf5; font-size: 13px; text-decoration: none;
}
.menu-item:hover { background: var(--audit-nav-hover); color: #fff; }
.menu-item.selected { background: var(--audit-nav-selected); border-left-color: #17b8dd; color: #fff; }
.no-role-banner { margin-bottom: 8px; }
</style>
