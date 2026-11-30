// 三级导航配置（UI（用户界面）对齐切片，分支 feat/ui-align-nav）：侧栏与页签条的唯一真源。
// 结构逐项对照原型 prototype/m1—m9（2026-11-29 在浏览器里逐个点开原型菜单取得）：
//   一级＝侧栏模块（带线性图标、可折叠）→ 二级＝模块下的菜单项 → 三级＝内容区顶部页签条。
// 页签有三种：
//   - 有 to：挂在现有页面上（query 用来区分同一页面里的不同页签，例如数据分析看板的四个分析）；
//   - 有 hint、host 没有 to：功能已有、但目前做在别的页面里（如现场问题确认单在台账的问题详情里办理），
//     点击时跳到 host 页面并提示去哪里办理，待拆页后改为 to；
//   - 都没有：本期尚未建设，点击时提示「尚未建设」。与原型「该模块原型待后续设计」的处理一致。
// 菜单名称说明：原型的「标准IOSA检查单」等名称里含英文缩写，按 AGENTS.md 写作规范（缩写须括注中文），
// 侧栏宽度放不下括注，这里沿用系统原有的不含缩写的名称（标准检查单、自制检查单、检查单模板）；
// 「CR（符合性报告）」「PDF（便携文档格式）」按规范括注。

import type { PermissionCode } from '~~/server/utils/permission-service'

export type NavIcon = 'home' | 'calendar' | 'book' | 'clip' | 'build' | 'loop' | 'file' | 'user' | 'gear' | 'pen' | 'folder'

export interface NavTab {
  label: string
  /** 页面路由；没有时为占位页签（见文件头说明） */
  to?: string
  /** 同一页面区分不同页签用的查询参数（只比较这里列出的键） */
  query?: Record<string, string>
  /** 额外归属到本页签的路由前缀（例如从列表进入的详情页） */
  also?: string[]
  /** 功能已有但在别处办理时的指引文字 */
  hint?: string
  /** 与 hint 配套：点击时跳到实际办理的页面（不参与「当前页签」的判定） */
  host?: string
}

export interface NavMenu {
  key: string
  label: string
  icon?: NavIcon
  tabs: NavTab[]
  /** 需要的权限码；没有该权限时整项不显示（目前只有操作日志） */
  permission?: PermissionCode
}

export interface NavModule {
  key: string
  label: string
  icon: NavIcon
  menus: NavMenu[]
}

const NOT_BUILT = '尚未建设（本期未纳入），菜单位置与原型保持一致'

export const NAV: NavModule[] = [
  {
    key: 'portal', label: '质量审计门户', icon: 'home',
    menus: [
      { key: 'workbench', label: '我的工作台', icon: 'book', tabs: [{ label: '任务工作中心', to: '/portal/workbench' }] },
      {
        key: 'analysis', label: '数据分析看板', icon: 'calendar',
        tabs: [
          { label: '不符合项趋势', to: '/portal/analysis', query: { tab: 'trend' } },
          { label: '重复问题前十', to: '/portal/analysis', query: { tab: 'repeat' } },
          { label: '平均关闭天数', to: '/portal/analysis', query: { tab: 'closing' } },
          { label: '审计覆盖率', to: '/portal/analysis', query: { tab: 'coverage' } },
        ],
      },
    ],
  },
  {
    key: 'plans', label: '审计计划管理', icon: 'calendar',
    menus: [
      {
        key: 'annual', label: '年度审计计划', icon: 'book',
        tabs: [
          { label: '计划编制', to: '/plans/annual' },
          { label: '年度计划', to: '/plans/annual-published' },
          { label: '计划审批', to: '/plans/annual-approval' },
          { label: '计划变更', to: '/plans/annual-changes' },
        ],
      },
      { key: 'monthly', label: '月度执行计划', icon: 'calendar', tabs: [{ label: '月度任务分解', to: '/plans/monthly' }] },
      { key: 'special', label: '审计专项计划', icon: 'pen', tabs: [{ label: '专项计划安排', to: '/plans/special' }] },
      { key: 'tracking', label: '计划执行跟踪', icon: 'clip', tabs: [{ label: '执行看板', to: '/plans/tracking' }] },
    ],
  },
  {
    key: 'items', label: '审计事项管理', icon: 'book',
    menus: [
      {
        key: 'library', label: '审计事项清单', icon: 'book',
        tabs: [
          { label: '事项清单', to: '/items' },
          { label: '标准导入', to: '/items/import', also: ['/items/import-review'] },
        ],
      },
      { key: 'standard', label: '标准检查单', icon: 'calendar', tabs: [{ label: '标准检查单', to: '/items/checklists' }] },
      { key: 'custom', label: '自制检查单', icon: 'pen', tabs: [{ label: '自制检查单', to: '/items/custom-checklists', also: ['/items/custom-checklist-detail'] }] },
      { key: 'templates', label: '检查单模板', icon: 'clip', tabs: [{ label: '检查单模板', to: '/items/checklist-templates' }] },
    ],
  },
  {
    key: 'execution', label: '审计检查实施', icon: 'clip',
    menus: [
      { key: 'pending', label: '待实施检查单', icon: 'book', tabs: [{ label: '待实施检查单', to: '/execution/pending', also: ['/execution/assessment'] }] },
      { key: 'submitted', label: '已实施检查单', icon: 'calendar', tabs: [{ label: '已实施检查单', to: '/execution/submitted' }] },
    ],
  },
  {
    key: 'internal', label: '内部审计管理', icon: 'build',
    menus: [
      { key: 'in-checklists', label: '内审检查单管理', icon: 'book', tabs: [{ label: '内审检查单' }, { label: '内审模板库' }] },
      { key: 'in-execution', label: '内审检查实施', icon: 'calendar', tabs: [{ label: '内审计划' }, { label: '内审检查实施' }] },
      { key: 'in-verification', label: '内审整改验证', icon: 'pen', tabs: [{ label: '内审整改验证' }] },
      { key: 'in-reports', label: '内审报告管理', icon: 'clip', tabs: [{ label: '内审报告管理' }] },
    ],
  },
  {
    key: 'closure', label: '整改闭环', icon: 'loop',
    menus: [
      {
        key: 'issues', label: '不符合项处理', icon: 'book',
        tabs: [
          { label: '不符合项台账', to: '/issues' },
          { label: '现场问题确认单', to: '/issues/confirmations' },
          { label: '风险等级评估', to: '/issues/risk' },
        ],
      },
      {
        key: 'root-cause', label: '根因分析', icon: 'calendar',
        tabs: [
          { label: '根因分析台账', to: '/issues/root-analysis' },
          { label: '根因分析审批', to: '/issues/root-approval' },
        ],
      },
      {
        key: 'tracking', label: '整改跟踪', icon: 'pen',
        tabs: [
          { label: '整改任务', to: '/issues/rectify' },
          { label: '整改验证单', to: '/issues/verification' },
          { label: '整改预警', to: '/issues/alerts' },
        ],
      },
      {
        key: 'archive', label: '整改归档', icon: 'clip',
        tabs: [
          { label: '整改档案库', to: '/issues/archive' },
          { label: '查询与追溯', to: '/issues/trace' },
        ],
      },
    ],
  },
  {
    key: 'reports', label: '符合性报告', icon: 'file',
    menus: [
      {
        key: 'cr', label: '符合性报告管理', icon: 'book',
        tabs: [
          { label: 'CR（符合性报告）生成', to: '/reports/cr' },
          { label: '报告模板管理', to: '/reports/templates' },
        ],
      },
      { key: 'ar', label: '审计报告管理', icon: 'calendar', tabs: [{ label: '审计报告台账', to: '/reports/ar' }] },
      {
        key: 'output', label: '输出参数配置', icon: 'pen',
        tabs: [
          { label: '字体配置', to: '/reports/output', query: { tab: 'font' } },
          { label: '水印配置', to: '/reports/output', query: { tab: 'watermark' } },
          { label: '页面版式', to: '/reports/output', query: { tab: 'page' } },
          {
            label: '数字签名', host: '/reports/cr',
            hint: '演示版不做 PDF（便携文档格式）数字签名（已确认的取舍）。报告以业务电子签认留痕：符合性报告记录定稿人与定稿时间，审计报告记录审核办结人、时间与所签内容修订；正式的数字签名与证书体系列入正式版建设，签名服务未接入前不会把文件标为已数字签名。',
          },
        ],
      },
    ],
  },
  {
    key: 'auditors', label: '审计员资质管理', icon: 'user',
    menus: [
      { key: 'roster', label: '审计员档案', icon: 'book', tabs: [{ label: '审计员档案', to: '/auditors' }] },
      { key: 'training', label: '培训记录', icon: 'calendar', tabs: [{ label: '培训记录' }] },
      { key: 'performance', label: '业绩评价', icon: 'pen', tabs: [{ label: '业绩评价' }] },
      { key: 'authorization', label: '专业授权', icon: 'clip', tabs: [{ label: '专业授权', host: '/auditors', hint: '专业授权目前在「审计员档案」中按人查看（待建设独立的授权管理页）' }] },
      { key: 'expiry', label: '到期提醒', icon: 'clip', tabs: [{ label: '到期提醒' }] },
    ],
  },
  {
    key: 'system', label: '系统管理', icon: 'gear',
    menus: [
      { key: 'org', label: '组织与用户', icon: 'book', tabs: [{ label: '组织与用户' }] },
      { key: 'roles', label: '角色与权限', icon: 'calendar', tabs: [{ label: '角色与权限' }] },
      { key: 'flows', label: '流程配置', icon: 'pen', tabs: [{ label: '参数与流程配置', to: '/settings' }] },
      { key: 'dictionary', label: '业务字典', icon: 'clip', tabs: [{ label: '业务字典' }] },
      { key: 'notices', label: '通知中心', icon: 'clip', tabs: [{ label: '通知中心', to: '/portal/notifications' }] },
      { key: 'integration', label: '接口与通知配置', icon: 'clip', tabs: [{ label: '接口与通知配置' }] },
      { key: 'logs', label: '操作日志', icon: 'clip', permission: 'log.operation.view', tabs: [{ label: '操作日志', to: '/operation-logs' }] },
    ],
  },
]

/** 页签点击时的提示文字（占位页签） */
export function tabNotice(tab: NavTab): string {
  return tab.hint ?? `「${tab.label}」${NOT_BUILT}`
}

/** 菜单是否有可进入的页面——自己的页面或实际办理的页面（都没有时侧栏标「待建」） */
export function menuBuilt(menu: NavMenu): boolean {
  return menu.tabs.some((t) => t.to || t.host)
}

/** 菜单的默认落点：第一个有页面的页签，其次第一个在别处办理的页签 */
export function menuEntry(menu: NavMenu): NavTab | undefined {
  return menu.tabs.find((t) => t.to) ?? menu.tabs.find((t) => t.host)
}

export interface NavPosition { module: NavModule; menu: NavMenu; tab: NavTab }

function tabMatches(tab: NavTab, path: string, query: Record<string, unknown>, exactOnly: boolean): boolean {
  if (!tab.to) return false
  const pathHit = path === tab.to || (!exactOnly && (tab.also ?? []).some((p) => path === p || path.startsWith(`${p}/`)))
  if (!pathHit) return false
  if (!tab.query) return true
  return Object.entries(tab.query).every(([k, v]) => query[k] === v)
}

/**
 * 当前路由在导航里的位置。先找路径与查询参数都吻合的页签；带 query 的页面在没有该参数时
 * 落到这组的第一个页签（例如直接打开 /portal/analysis 视为「不符合项趋势」）。
 */
export function resolveNav(path: string, query: Record<string, unknown>): NavPosition | null {
  const normalized = path.length > 1 ? path.replace(/\/+$/, '') : path
  for (const exactOnly of [true, false]) {
    for (const module of NAV) {
      for (const menu of module.menus) {
        const tab = menu.tabs.find((t) => tabMatches(t, normalized, query, exactOnly))
        if (tab) return { module, menu, tab }
      }
    }
  }
  for (const module of NAV) {
    for (const menu of module.menus) {
      const tab = menu.tabs.find((t) => t.to === normalized)
      if (tab) return { module, menu, tab }
    }
  }
  return null
}
