# M4（里程碑 4，报告）里程碑末专项清理记录

- 日期：2026-11-29。执行：自主接力（autopilot，自主接力）窗口的专项清理子代理（照 M3（里程碑 3，整改闭环）先例 e0f49a5）。
- 分支：`feat/m4-execution`（九票已关票）。未做任何 git 提交（铁律——提交由窗口做）；未改 `.scratch/autopilot/` 与 `data/` 下任何文件。
- 范围：任务书八项候选。行为不变是硬约束——测试断言零改动、用例数零增减；测试文件的改动全部是注释/标题括注（标题非断言，vitest 用例计数不变——M3 先例⑩同款）与零处副本删除（本切片无可删副本）。

## 一、逐项处置

1. **历史四处「微软文字格式」统一——已做（含漏网连带 9 处，如实记）**。任务书点名四处全部改「微软文字处理格式」：`server/utils/archive-file-service.ts` 媒体类型名两处（47—48 行）、`server/utils/import-service.ts` 拒绝文案一处（78 行）、`app/pages/items/import.vue` 上传说明一处（227 行）。核对中发现同措辞漏网 9 处一并统一（照 M3 先例②「漏网补改」口径）：M4（里程碑 4，报告）新增页面 `app/pages/reports/ar.vue` 三处（注释两处＋导出按钮文案）、`app/pages/reports/cr.vue` 三处（同族）、`docs/design/standard-import-parsing-solution.md` 两处、`docs/agents/project-context.md` 一处。测试只断言 `toContain('请先用 Word 另存为 .docx')` 与 `PDF（便携文档格式）文档`，不含该措辞——无行为影响。
2. **锁文件 193 条历史官方源——评估后不做，记理由**。实测 `npm install --package-lock-only --registry=https://registry.npmmirror.com --legacy-peer-deps`（退出码 0）对 `package-lock.json` **零改动**（与备份逐字节一致）——npm 的机制是保留锁文件内既有 resolved（解析地址），registry（源）参数只决定新增条目走哪个源，任务书给的操作路径达不成统一。唯一能改写这 193 条的路是删除锁文件全量重装：1027 个包全部重新解析版本，semver（语义化版本）范围内会漂到新版本，与「行为不变」铁律冲突；逐条手改 193 个 URL 则违反「不用脚本批量改文件」的纪律且有笔误风险。现状保留（integrity（完整性哈希）与镜像一致、官方源本机可达，安装不受影响）。
3. **generateCrWord/generateArWord 同体合一——已做**。两函数（原 938—946 行）逐字同体（分派实靠报告行类型），合一为 `generateReportWord`；生产代码零调用旧名（两个导出接口全走 `generateReportFile`），唯调用方是 `test/report-output.test.ts` 一个文件——按「调用方少的路线优先」保留两个旧名导出为别名（`export const generateCrWord = generateReportWord`、`generateArWord` 同式），**测试零改动**。
4. **http-errors 双版 catch（捕获）链抽共用——已做**。`server/utils/http-errors.ts`：同步 `domainResult` 与异步 `domainResultAsync` 逐字重复的四行映射链抽为私有 `mapDomainError`（命中 rejected（拒绝）/forbidden（无权）/missing（缺失）三类时换成 400/403/404，否则原样返回由调用方再抛——语义与原内联逐字等价）；内联两份 errors 参数类型抽为私有接口 `DomainErrorMap`（字段注释从同步版签名原样搬入）。导出面不变（两个公开函数签名照旧）。
5. **portal（门户）装载器抽共用＋plan_change（计划变更）批量化——已做**。`server/utils/portal-service.ts` 新增私有 `loadEventObjects(db, events)`：待办 `listTodos` 与已办 `listDone` 各约 36 行的同构装载段（提交行/实例/问题/确认单/延期/报告/批次/计划变更八类）收成一份；连带把四处逐行回查循环全部批量化——`listTodos` 的问题行两段逐行查询、`listDone` 的实例与问题行三段逐行查询（Set（集合）去重后一次 inArray（批量包含查询），Map 内容与原逐行装载等价）、`listDone` 的 plan_change 分支循环内 `db.select` 逐行查询（任务书点名项）改为 `changeById` 批量取。`listTodos` 独有的检查单版本行（versionRows——审批快照回退与状态拼装用）不进共用件、留在原位。**两侧 switch（分支拼装）不合一是有意取舍**：待办侧每分支除标题三元组外还有期限/状态/入口列且缺行语义与已办不同（待办跳过整行、已办保持默认标题；issue（问题）标题后缀、报告单位两处形态真实有差），强行参数化共用会让分支体变长——与 M3 先例⑦「参数比逻辑多不抽」同族判断，请兜底评审复核口径。
6. **analysis（分析）single（取参助手）收共用——已做（实为九份，非十份——如实记）**。`server/api/analysis/` 十个接口中九个复抄 `const single = (value) => Array.isArray(value) ? value[0] : value`（coverage/periods 不取查询参数、无此行）。http-query.ts（既有共用提取器）的两个函数语义不同（数组视为「没传」），不能混用——**新增** `querySingleParam`（重复键取首个、其余原样；类型校验留给服务层）入 `server/utils/http-query.ts`（照先例形态），九个接口删本地定义改 import。语义逐字等价（同名逻辑搬家）。
7. **analysis-service taskId（任务标识）回填查询消除——已做**。`server/utils/analysis-service.ts` 的 `loadAnalysisIssues`：主联查已 join（联接）audit_task（审计任务）却只取 code/name，下面又按 executionId（实例）批量回查一次取 id。主查询加一列 `taskId: auditTask.id`（类型同步加字段），删回填查询段（原 276—283 行），返回映射直取 `row.taskId`。等价性：回填查询与主查询走同一 join 键，取到的 id 恒等于行内 auditTask.id；原 `?? 0` 兜底在 innerJoin（内联接）下永不触发。装载行注释原样保留改述。
8. **M4 diff（差异）涉及文件裸缩写负向扫描补注——已做（两轮）**。对 d1c4e07...HEAD 涉及的 111 个代码文件，用 grep（搜索）负向预查（排除已括注形态〔全角半角括号与〔〕〕、条目号连字符 CR-01/AR-02/PDF-03、JSON. 方法名、映射键/数组值/代码比较字面量、条款键前缀 S:ORG、标记值 [MA]）扫 CR/AR/ORG/PDF/JSON/Word/Excel/API/PID/TOP10/ISM/IOSA/ISARP/DSP/CAB/FLT/MNT/GRH/CGO/SEC/CF/VR/FO/RP/MA/SMS。第一轮补注 25 处、复扫再捕 4 处，共 **29 处**：
   - `server/utils/report-output-service.ts` 15 处（裸 Word×9、Excel×1、CR12 样例标记、ISARP（IOSA 标准与建议措施）二次、docx（Word 生成库）内嵌、CR 与 AR 分派注释）；
   - `server/utils/numbering-service.ts` 3 处（种类键/种类码 AR 注释两处＋「没有种类码「AR」」错误消息——测试断言的是 CF（现场问题确认单）路径 `/没有种类码「CF」.*重跑种子/`，AR 路径消息无断言，核对后改）；
   - `server/utils/permission-service.ts` 1 处（report.write 描述尾注「AR 另开放任务组长」——测试断言 `toContain` 子串匹配「…起草与提交」，改后缀不影响）；
   - `server/utils/report-object-types.ts`、`server/utils/report-template-service.ts` 各 1 处（CR 裸）；
   - `app/layouts/default.vue` 1 处（注释 CR 两处一行）、`app/pages/reports/cr.vue` 1 处（页头注释「注册期与 CR 的关系」）；
   - 测试 4 文件 8 处：`test/analysis-service.test.ts`（RP（建议措施））、`test/seed-data.test.ts`（AR/FO）、`test/e2e-m4-reports.test.ts` 两处（「docx（Word 文件格式）」措辞统一＋Word＋PDF＋AR 注释行）、`test/report-output.test.ts` 5 处（含两个 describe（描述块）标题与一个 it（用例）标题——标题非断言，用例计数不变）。
   - **豁免如实记**：界面文案 `app/pages/reports/templates.vue` 521 行「（CR-09）」等条目号留在界面（本次范围是裸缩写括注，条目号清理是 M3 先例②的专项、任务书未点名，不动）；rectification-object-types.ts 65 行 AR 系跨行括注误报；seed.ts/analysis.vue/cr.vue/disciplines.ts 的映射键与专业码数组值为既有豁免类。

## 二、验证数字

- `npm run typecheck`（类型检查）：**退出码 0**、错误 0、警告 0（中途一次＋收尾一次均 0）。
- 串行全量 `npx vitest run --no-file-parallelism`：**45 个文件 996 项全部通过**（与工单 09 收口基线 45 文件 996 项持平——文件数、用例数均不变；数字见下「窗口验证」）。
- 分项中途验证：⑤后 portal-service.test.ts 29 项过；⑦后 analysis-service.test.ts 21 项过。
- 真实库一族与真实存档前后不变：`data/audit.db` md5 前后均 `a7c21e01d619b89f90d47026fc08c35c`；`data/uploads` 1 个文件 md5 前后一致；全程未连真实库（无任何 db:migrate（库迁移）/连库命令）、未触碰 `data/uploads`（第 2 项的 npm install --package-lock-only（仅锁文件）不装包、不触 node_modules（依赖目录）与数据）。

## 三、删行统计

- 30 个文件改动，合计 **180 插入 / 213 删除**（净 −33）：server（服务端）20 文件 157+/190−（其中 analysis 接口九文件 66+/66− 全是改引等量替换、portal-service 37+/71− 是装载段收拢净减）、app（前端）4 文件 9+/9−、test（测试）4 文件 11+/11−（全部为注释/标题括注原行改写——**断言零改动、用例数零增减**）、docs（文档）2 文件 3+/3−。无新增文件（共用件全部落位在既有文件内：http-query.ts/querySingleParam、http-errors.ts/DomainErrorMap＋mapDomainError、portal-service.ts/loadEventObjects、report-output-service.ts/generateReportWord）。
- package-lock.json 与 package.json 零改动（第 2 项定案不做的实测佐证）。

## 四、留给后续/拿不准的点

- 第 5 项两侧 switch 拼装不合一的判断（待办/已办缺行语义与形态差异是实的），请兜底评审复核口径。
- 第 6 项实为九份复抄（coverage/periods 无查询参数），任务书「十份」计数出入如实记。
- 第 8 项界面条目号（templates.vue 521 行「（CR-09）」）未清理——不在本次裸缩写范围；若按 M3 先例②口径要移注释，建议单列小项。
- 第 2 项 193 条官方源 resolved（解析地址）留存量：等未来某次真实的全量依赖升级（有票面授权）时顺带统一，不为此单独冒险。
