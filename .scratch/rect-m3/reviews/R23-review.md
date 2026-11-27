# 评审报告 R23：rect-m3 工单 09 收尾（实施第九票〔末票〕，低风险）（code-review 技能）

- 评审范围：git diff b7ca816...344b9be（交付物＝`test/e2e-m3-rectification.test.ts`〔1175 行、10 用例〕＋工单 09 Comments；无生产代码改动）
- 评审请求：`.scratch/rect-m3/review-request.md`（R23 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

**硬违规（AGENTS.md 写作规范「每次出现」括注）**
1. 测试 L138 注释「（两项 S＋两项 RP（建议措施））」——第二个 S（强制标准）裸用。
2. 测试 L210 注释「——S 派生发现项、RP 派生观察项」——S（强制标准）与 RP（建议措施）二次出现均裸用。
3. 工单 L64「systemCode=SMS/objectType=issue/mode=simulated」SMS（安全管理体系）裸用；「恰 AR/CF/FO/VR 四键」中 AR（审计报告）、FO（问题编号）全篇无括注，CF（现场问题确认单）、VR（整改验证单）二次裸用。
4. 工单 L78「integration_record 取值 SMS/issue/simulated」SMS 二次裸用。

**判断题**
- 裸「S: 前缀」（测试 L26、L1117）沿工单原文写法，可视为检查项键标识符，容忍；裸「SMSR」（测试 L767、工单 L78，回执编号前缀）建议括注或注明系编号规则标识。
- Duplicated Code（重复代码）：uploadFile、reviewUrl、reviewAll、rejectReason 四个辅助本票各添全库第五／六份副本（e2e-checklist、item-library-query、publish-diff-pdf、e2e-standard-import 等旧文件在先）；org 树拍平 walk 第 4 份；shiftDays 第 3 份且与 M2（里程碑 2，计划与执行）实现分叉（彼用 todayInChina 包裹、此切 ISO 串）——建议提取进 test/helpers 共用件，票面「复用步骤写法」只许可照抄不许可继续增殖。
- 无权限账号构造块第 2 份：票面已声明照 nodownload 先例，可接受；未发现 Speculative Generality（投机通用性）。
- 真实数据守卫（测试 L63—66、L120—124）与既有端到端文件逐字同构；测试名全中文；断言口径（toMatchObject＋中文标签、rejectReason 中文拒因、直查库钉落点）与 M2（里程碑 2，计划与执行）先例一致——通过。

## Spec 轴（规格）

- **缺失**：①票面「工单 01—08 的每个新接口至少一条通路径，加未登录 401、无权 403、入参不合法 400 的形态」——延期驳回接口 `POST /api/extensions/[id]/reject`（`server/api/extensions/[id]/reject.post.ts` 存在，规格「驳回须写意见」）在 `test/e2e-m3-rectification.test.ts` 全文零调用，四形态全缺；②`GET /api/issues/[id]/actions`（`server/api/issues/[id]/actions/index.get.ts` 存在）无登录态通路径，仅见于 401 列表（测试 L930），仅 POST 同路径有用例。
- **越界**：无。测试引用的 `helpers/test-isolation`（2026-11-23 R04 既有）、`api-session`、`pushSms` 均为既有件；`norectify` 账号照 M2 nodownload 先例，未见生产代码改动迹象。
- **存疑**：①映射表八行基本逐行钉住（awaiting_confirmation L265、root_analysis L430、action_planning L475、rectifying L501/L564、closed L590、withdrawn L845），唯「验证材料首提/**再提**→awaiting_verification」只断言了首提（L540 label），再提（L577-580）未断言状态回「待验证」；②期限独立重算器成立（读种子 calendar/calendar_day 自算、仅 import type，不引 deadline-service 函数），唯 defaultWorkdays＝10 为字面量非读 deadline_rule（L323），靠 L423 断言配置值兜底；③登记核对中权限码恰十八、evidence.download 五角色种子、服务端模块登记、页面路由、shared/utils 无新增系读代码核对无断言（票面证据「读代码＋测试输出」允许），其余登记项均有断言钉住；④写接口 401 仅抽样 3 条、六权限码 403 一码一条——「形态」抽样口径与窗口陈述一致，非逐接口；⑤源评估「退回补充为符合」以直改库替代 M2 链路（L273-276，取舍已声明），差异标记核心逻辑仍覆盖。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零越界；两条接口覆盖缺口（驳回零调用、GET actions 无通路径）为票面明文要求，必补；其余为簿记补注与一条状态断言。必改项：

1. 补延期驳回接口覆盖：通路径（驳回一条延期、意见入 `root`——不对，延期驳回意见入延期单事件）＋缺意见 400＋未登录 401＋无权 403 四形态（实施子代理）。
2. 补 `GET /api/issues/[id]/actions` 登录态通路径断言（实施子代理——主链措施段顺手一条）。
3. 补「再提→awaiting_verification」状态断言（存疑①——一行）。
4. 缩写补注：测试 L138/L210（S〔强制标准〕/RP〔建议措施〕二次出现）、SMSR（测试 L767＋工单 L78——注明系回执编号规则前缀）由实施子代理随用例一并改；工单 L64/L78 四键与 SMS 括注（窗口直改）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1—3＋测试侧补注退实施子代理；必改 4 工单侧窗口直改。
- 判断题「测试辅助函数增殖」（四辅助第五六份、org-walk 第四份、shiftDays 第三份且与 M2 分叉）**登记里程碑末专项清理**——测试侧共用件提取（`test/helpers/`），连同此前登记的服务侧同构清单一起做。
- 「S: 前缀」沿检查项键标识符容忍；无权限账号第二份照声明先例接受。
- 存疑②③④⑤维持现状（配置断言兜底、票面口径允许、抽样与声明一致、直改库已声明）。
