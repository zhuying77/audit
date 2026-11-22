# 邮航运行质量审计管理系统（演示版）

货运航空公司内部质量审计管理系统：一条内审作业流程、一套引擎；IOSA（国际航协运行安全审计）标准库作为审计依据，CR（符合性报告）是审计报告的格式之一。对标替代 IMX。**现阶段定位为演示**，架构从简、快速迭代优先。

## 目录导览

| 路径 | 内容 |
|---|---|
| `邮航质量审计系统建设需求说明书.md` | 需求说明书（暂在根目录） |
| `设计要点总结-交接.md` | **跨会话入口**：设计要点、已确认决策、各模块进度——新会话先读它 |
| `materials/` | 参考资料：`requirements/`（需求原文）、`standards/`（ISM（IOSA 标准手册）Ed17/Ed18/成熟度评估）、`regulation/`（公司规范与 SMS（安全管理体系）手册）、`sample/`（CR 样例）、`imx/`（参考产品手册） |
| `design/` | 设计产物（业务流程图等） |
| `prototype/` | 可点击 HTML（超文本标记语言）原型（m1-m6 入口 + assets） |
| `tools/` | 资料文本提取脚本（pdf_text.py、docx_text.py） |
| `docs/adr/` | ADR（架构决策记录） |
| `docs/agents/` | 多智能体协作协议与技能配置 |
| `.scratch/` | 本地工单跟踪器：规格说明书与工单（按需生成） |
| `src/` | 正式代码（Nuxt 应用，脚手架时生成） |

## 技术栈（待 ADR（架构决策记录）正式化）

Nuxt（Vue 全栈框架）+ Element Plus + SQLite（嵌入式单文件数据库）+ Drizzle（ORM（对象关系映射）），CR（符合性报告）生成用 Node `docx` 库。

## 开发工作流

采用 Matt Pocock 技能集流水线：`/to-spec` → `/to-tickets` → `/implement-spec`（内含 TDD（测试驱动开发）与 `/code-review`）。多智能体协作（ZCode 主力实现 + Codex 外部评审）协议见 `docs/agents/multi-agent.md`。
