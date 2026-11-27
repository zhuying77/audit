# 评审报告 R16：rect-m3 工单 06 整改验证与关闭（实施第六票）（code-review 技能）

- 评审范围：git diff a26e3f2...e6a23fd（16 个文件＋2196/−24；只读子代理读差异文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-06-r16-diff.txt`）
- 评审请求：`.scratch/rect-m3/review-request.md`（R16 版）
- 双轴子代理：两个新的只读子代理（规范轴＋规格轴），报告逐字落盘如下

## Standards 轴（规范）

- **硬违规（写作规范）**：`app/pages/issues/verification.vue:257` 界面文案带内部条目号——模板 `<p class="muted">历次结论、意见与人员只读保留（不能清空失败历史——VERIFY-03 的业务口径：…）</p>`。AGENTS.md 明文「界面文案纯业务语不写内部条目号」，且 `app/pages/issues/rectify.vue:831` 注释自证口径「条目号只在代码注释，不上界面」、台账页同义文案（`app/pages/issues/index.vue:806`）就未带条目号。修复：删「——VERIFY-03 的业务口径」改纯业务语。
- 判断题① Duplicated Code（重复代码）：`rectify.vue:555` `materialBytes` 与 `verification.vue:28` `bytes` 为本票新增的两份同构字节格式化函数，建议收拢一份至 `app/utils`。
- 判断题②：`server/utils/archive-file-service.ts:45-49` 注释枚举 dirKind（目录段）「assessments／confirmations／actions」与对象类型三例未随本票第四类 verifications／problem_verification 更新（该文件不在差异内，清单已失真）。
- 判断题③（轻）：`index.vue:781` 验证记录六列表与 `verification.vue:231` 历次记录表模板同构复抄（仓库各页自持表格系惯例）；`test/verification-service.test.ts:457` 用例名「各形态被拒不落数据」体内无被拒调用、仅状态复查。
- 六件核实达成：①缩写括注逐文件全量扫过（服务、五接口、两页、测试 627 行、prep（准备脚本）、工单 Comments），无其他漏注；②附件上传/下载/路径归属校验全走 archive-file-service（存档共用件），无第四份复抄，白名单沿 evidence-service（评估证据服务）导出；③验证状态/方式/结论/事件动作四组词表全收 `issue-labels.ts`，三页同引；④五接口权限闸均在取 body（请求体）/表单/文件之前，domainResult（共用映射）的 forbidden（禁止）参数为 http-errors.ts:39 既有支持；⑤测试名全中文、逐字节不变断言用整行 `toEqual`；⑥双闸（权限码＋can）与 .link 邮航蓝沿 rectify.vue 既有写法。

## Spec 轴（规格）

- 缺失：无。票面 11 项验收逐条核对均有实现与测试证据：一对一（issue_id 唯一）＋复合外键（跨问题确认单被 FOREIGN KEY 拒——测试钉住）、缺项逐条报出与重复提交双闸、方式/结论词表、fail（失败）意见必填、pass（通过）同一事务调 closeAndArchiveTx（关闭归档事务函数）且「不改原评估、不影响检查完成数」的评估行/提交行逐字节不变断言真实存在、失败冻结与 attempt（次数）递增、evidence.download（证据下载）操作日志、事件记账、页面双闸；无权 403（禁止）服务层双向钉住（票面明证「证据：服务层测试」），覆盖够。
- 越界：三处超票面「影响面」清单，均已声明、判可接受：①台账详情「整改验证」区块点亮（getVerificationSummary 并入 getIssueDetail——工单 01 占位「随工单 06 点亮」预告的票间衔接）；②issue-labels.ts（词表）验证词表收拢（沿 R04（第 4 轮）先例）；③冒烟预备脚本扩 --with-verification（未带参数行为不变）。
- 存疑：①票面事件条「关闭……（对象类型 problem_verification 或 verification_record）」——closed_archived（关闭归档）事件实际挂 issue，系复用工单 04 服务的必然，可接受；②「配对约束的拒绝形态」在不收客户端配对值（取舍⑧）下已无拒绝形态，测试以落库 processing_result（处理结果）断言代替，语义达成；③pending（待验证）先查先拒在事务外，并发重复提交靠 uq_verification_pending 兜底但报 SQLite（嵌入式数据库）原生错误（恐 500）——兜底语义正确、可读性妥协可接受。取舍①（服务层权限兜底）与③（缺项先于阶段闸、终局态仍最先拒）独立判断均成立。

## 结论

- [ ] 通过（两轴均无重大发现）
- [x] 有条件通过（列必改项）
- [ ] 需返工

判据（ZCode 按技能发现归纳）：两轴零缺失、越界与存疑均判可接受；必改为一条界面文案硬违规＋三处小收拢。必改项：

1. `verification.vue:257` 删内部条目号改纯业务语（窗口直改）。
2. `archive-file-service.ts:45-49` 注释清单补第四类（窗口直改）。
3. 字节格式化函数收拢一份至 `app/utils`、两页改引（判断题①采纳——实施子代理）。
4. `test/verification-service.test.ts:457` 用例名改与体内一致（判断题③后半采纳——实施子代理）。

## Comments（ZCode 处置，2026-11-27）

- 必改 1、2 窗口直改；必改 3、4 退实施子代理处置。
- 判断题③前半（两页记录表模板同构）沿「各页自持表格」惯例留档不改。
- 高风险票计数：R16（第 16 轮）有条件通过＋处置 → R17（第 17 轮）通过即达成。
