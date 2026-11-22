# T0：Nuxt 脚手架 + 数据库初始化

Status: ready-for-agent
Spec: `.scratch/standard-import/spec.md`

## 范围

- 仓库根初始化 Nuxt 项目（ADR-0001 技术栈：Nuxt + Element Plus + SQLite + Drizzle）
- 引入 Vitest（测试框架）并配置可运行的最小测试示例
- 建立 Drizzle schema 骨架与迁移机制（本票只建空迁移链，七张业务表在 T1/T4 落地）
- 页面壳：顶栏 + 左侧两级导航 + 内容区（对齐原型 m3 框架与 UI（用户界面）信息架构），挂「标准导入」入口
- `.gitignore` 补充 Node 产物（node_modules、.data、.nuxt 等）

## 验收标准

1. `npm run dev` 启动，页面壳可访问，导航含标准导入入口
2. `npm run test` 通过最小示例
3. Drizzle 迁移命令可执行且生成 SQLite 文件
4. 原有 prototype/、docs/、materials/、tools/ 目录不受影响

## 测试要求

- 本票仅验证脚手架可跑（dev/test/migrate 三命令），业务测试从 T1 起
