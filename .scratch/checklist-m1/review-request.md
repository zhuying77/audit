# 评审请求 R12：checklist-m1 工单 04（名册改按角色取数）

- 评审范围：工单 04 的全部实现——git diff 515ddb8...951502c 的代码部分（`app/`、`server/`、`test/`；当前 HEAD（最新提交）：951502c；工单面 `.scratch/checklist-m1/issues/04-roster-by-role.md`，实施记录在其 Comments 首条）
- 规格来源：`.scratch/checklist-m1/spec.md`——「每张票的共同约定」与 Out of Scope 一节（本票承接 M0（里程碑 0）评审遗留的哪几条）；待用户裁定 D8 已裁定同意暂定做法（`.scratch/autopilot/deferred.md` 裁定节）
- 规范来源：`docs/adr/`（两份架构决策记录连同修订记录——本票正文即指出原先 `json_extract` 与 ADR（架构决策记录）0001「代码不直接写 SQL（结构化查询语言）」的出入）、`AGENTS.md` 写作规范（全大写缩写每次括注中文）、Fowler（福勒）坏味道基线
- 工单 01—03 的产物（登录门、权限服务、写接口权限）不在本次评审范围，但本票改了 `permission-service.ts` 一处（`activeBindingCount` 行为不变地抽成导出函数——工单 02 已评审文件的最小追加，实施取舍①）
- 替用户先做的取舍：实施细节四条，逐条列在工单 Comments 首条（未登延后账本——不构成需求分叉）；取舍②提请知悉：名册一路有效期比较用 Drizzle（对象关系映射）算子、permission-service 同款比较仍是 `sql` 模板，两处写法风格不一
- 重点：①入册条件与按专业筛选的口径是否与票面一致（在用绑定＋当天有效期内＋角色在用；有效期边界含当天；暂停/撤销/过期/未生效的授权不算）；②「今天」可传入是否真实成立（服务层与接口两条证据）；③`json_extract` 与 `seedKind` 的全局搜索结论是否成立；④登录页账号清单不受影响；⑤`activeBindingCount` 抽取是否行为不变；⑥端到端只增不减
- 输出：按协议第 5 节格式落盘 .scratch/checklist-m1/reviews/R12-review.md，每轴 400 字以内
- 计数说明：按分级制（decision-log process-001），本票为低风险票——一轮「通过」即关票
