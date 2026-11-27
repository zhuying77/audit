# 07: 整改预警与催办——阈值推导、站内通知行、逾期事件、预警页

**What to build:** 期限落值后要有预警（ARCH-01）：打开整改预警页时**现算**临期/逾期分级（推导不回写——issue 无任何列被写，domain-003 同款原则），对命中档位的问题写站内通知行（M2（里程碑 2，计划与执行）D19 先例——只写数据、不做通知中心页面），逾期首次出现与升级记业务事件；持 `ledger.manage` 者可对临期/逾期问题单项或批量催办（通知整改责任人并记事件）。建「整改预警」页（义务⑧⑩）。

**Blocked by:** 03（期限与延期——`due_on` 有值才有推导对象）。

**风险级别：** 低风险（推导纯函数＋通知行写入、不回写业务列，无冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/rect-m3/spec.md`（「整改预警与催办（工单 07）」节——推导口径的唯一全列处、票面不复述；「权限与菜单」、必列义务⑥⑧⑩、待用户裁定 D7；每张票的共同约定在 Further Notes）

Category: enhancement
Status: ready-for-agent

- [ ] 推导（ARCH-01、义务⑧）：推导对象、剩余天数口径、档位划分（临期及其档位、逾期升级档、普通逾期）以规格「整改预警与催办」节的推导口径为准（唯一全列处，票面不复述）；推导为纯函数、「今天」可传参固定日期（中国时区日历日）；消费 `notification_thresholds` 配置的整改两键——长风格键 `rectificationDueRemindDays`、`rectificationOverdueEscalationDays`（种子已备）；**推导不回写**——issue 无任何列被写（domain-003 同款原则）（证据：服务层测试——构造各档位问题重算比对；推导跑前后库无变化）
- [ ] 通知行（D7、M2（里程碑 2，计划与执行）D19 先例）：打开预警页时现算并对命中档位的问题写站内通知行——临期通知整改责任人（`responsible_person_id`）、逾期升级通知整改责任人＋原发现审计员；eventKey（事件键）带问题标识与档位，靠 `uq_notification_event`（收件人＋事件键）天然幂等——重复打开不重复写；`notification` 对象类型 `issue`（义务⑩使用侧）（证据：服务层测试——两次打开只一行、各档位收件人口径各一组）
- [ ] 逾期事件：逾期首次出现与升级记业务事件（dedupKey（去重键）幂等），已通知状态在事件里可查（设计 9 节）（证据：服务层测试——同一逾期不重复记事件、升级时新事件）
- [ ] 催办（ARCH-01）：持 `ledger.manage` 者对临期/逾期问题单项或批量催办——给整改责任人写站内通知行并记业务事件（D7：催办通知整改责任人，收件人不配置化——「字段撑不住」清单第 8 条）（证据：服务层测试——批量一次写多行＋事件）
- [ ] 页面 `/issues/alerts`（新建平级文件，侧栏加「整改闭环 → 整改预警」）：分级列表（按责任单位、办理状态筛选）、档位标注、催办动作（单项/批量，按 `ledger.manage` 显示）；打开页面即触发现算与通知行同步（证据：冒烟清单）
- [ ] 权限与形态：催办＝`ledger.manage`（无权 403、未登录 401、对象非临期/逾期 400）；预警读接口登录即可——端到端断言在工单 09 统一落（证据：服务层测试＋工单 09 对号）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（基线＝M2（里程碑 2，计划与执行）合并 main（主分支）后的通过数）（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库 `data/test-m3-*` 前缀）（证据：测试内的真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录）——开工前必读，是入口文件的硬性要求。
- 规格的「整改预警与催办（工单 07）」节（唯一全列处，逐句对齐）、「权限与菜单」、必列义务⑥⑧⑩、待用户裁定 D7、「字段撑不住、本切片不加列的九处」第 8 条、「每张票的共同约定」（Further Notes）。
- `.scratch/plan-m2/spec.md` 的待用户裁定 D19（通知只写数据不做通知中心页面——先例）、「数据约定（跨工单）」（时间与「今天」口径）。
- `.scratch/checklist-m1/spec.md` 的「按人授权（工单 02、03）」节——横切件契约方。
- `docs/agents/decision-log.md` 的 domain-003（推导不回写原则）；ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」——无调度器，预警在页面打开时推导。
- `server/db/schema.ts` 的 `notification`（`uq_notification_event`、`ix_notification_inbox`）、`issue`（`ix_issue_unit_state` 取数索引、`due_on`/`closed_at`/`ledger_status`）、`app_setting`（`notification_thresholds` 取值结构）；`shared/utils/china-date.ts`（「今天」函数）；工单 01—03 的产物。

### 做法

1. 预警推导模块 `server/utils/alert-derivation.ts`（新建，纯函数＋只读查询）：`deriveAlerts(db, now)`——返回各档位与剩余/逾期天数（不写库）；`syncNotifications(db, alerts, now)`——对命中档位写通知行（幂等 eventKey（事件键））与逾期/升级业务事件（dedupKey（去重键））。
2. 催办并入台账管理动作（小函数，可放 `server/utils/issue-ledger-service.ts` 或独立文件）：`remind`（单项）/`remindBatch`（批量）。
3. 接口：`GET /api/issues/alerts`（现算＋同步通知行＋返回分级列表）、`POST /api/issues/[id]/remind`、`POST /api/issues/remind-batch`。写接口开头 `requirePermission`；报错走共用映射。
4. 页面 `app/pages/issues/alerts.vue`（新建，平级文件；侧栏加菜单项）。
5. 测试：`test/alert-service.test.ts`（新建，服务层，专属库 `data/test-m3-alerts.db`：构造带 `due_on` 的各档位问题——数据准备照工单 03 测试的写法；「今天」传参固定日期钉档位）。

### 影响面

一个新推导模块、催办小函数、三个新接口、一个新页面与侧栏菜单项。预警推导不回写任何业务列，通知只写 `notification` 行。

### 对真实开发库意味着什么

本票不改开发库业务数据。通知行在用户打开预警页或催办时产生（站内数据，无通知中心页面与邮件渠道）；问题状态与期限不受预警影响。

### 不做

- 只动票面列出的范围；不新增表、不改表结构、不新增依赖（「每张票的共同约定」）。
- 通知中心页面与邮件渠道（NOTICE-02、NOTICE-03 的邮件侧——沿 M2（里程碑 2，计划与执行）D19 先例只写数据）。
- 预警的后台定时任务与逾期自动升级的定时触发（预警在页面打开时推导——ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」，无调度器）。
- 收件人配置化（D7 固定口径；要扩收件人须扩 `notification_thresholds` 配置取值，不改表）。

## Comments

### 中断与接手记录（2026-11-27，如实分段）

- **实施子代理于 09:00:22 撞 5 小时用量上限中断**——中断点在无头冒烟走查半程（自述「档位色已验证（红/橙/蓝），正要走查催办流程」）。中断前已完成：预警推导模块、三接口、预警页、词表、测试 `test/alert-service.test.ts`（18 项）、`tools/smoke-m3-prep.ts` 加 `--with-alerts`。**实施者未留下冒烟断言清单与取舍清单**——按「不代拟中断者的取舍」纪律，本票偏差交由 R18（第 18 轮）评审识别后如实记录处置，不预先编造取舍。
- **窗口接手补完**（「中断接手流程」——实现已完整，窗口自己补验证与探针）：typecheck（类型检查）退出码 0（警告 0）、全量 **34 个文件 761 项全过**（基线 743，＋18）、真实库一族与真实存档未触碰。探针（**独立库 `data/test-m3-probe7.db`＋独立端口 3908**——实施者冒烟服务的隔离库与 3907 端口当时正被用户在内置浏览器查看，未动）：预警列表 summary（临期 1＋逾期升级 1＝2，`today`/`remindDays`/`escalationDays` 随响应给出）、eventKey（事件键）带问题标识与档位（`issue.alert.overdue.1.3`／`issue.alert.due_soon.2.2`）、**重复打开 `notificationsCreated: 0`＝幂等**、收件人＝整改责任人（史国向）、单项催办 200、批量催办 200（数组结果）、审计员催办 403、未登录 401。冒烟服务与探针产物已按 PID（进程标识符）清理（3907 的留给用户，看毕可关）。
