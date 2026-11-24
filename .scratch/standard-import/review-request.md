# 评审请求 R08：standard-import T5（条款库查询 + 标准检查单页）——终轮确认（第一轮通过位）

- 评审范围：`git diff fa0092c...HEAD`（当前 HEAD：见下方「本轮基线」，分支 `feat/standard-import-t5`）。实现代码自 `0998f41`（R06 返工提交）起冻结未变；其后的提交均为评审工件（R07 报告落盘与本请求文件）。
- 规格来源：`.scratch/standard-import/spec.md`；本票工单与实施/返工记录在 `issues/05-item-library.md`（末尾两段 Comments）。
- 规范来源：`docs/adr/`（0001、0002 含修订 1–3）、`GLOSSARY.md`、`docs/design/standard-import-parsing-solution.md` §6/§7.1（D8）、AGENTS.md 写作规范。
- 上一轮报告：`.scratch/standard-import/reviews/R07-review.md`（结论=**有条件通过**：必改项仅 1 条——`review-request.md` 里一处「ORG」未括注；实现代码两轴均无必改项，规格轴结论为「通过」）。
- 输出：按协议第 5 节格式落盘 `.scratch/standard-import/reviews/R08-review.md`，每轴 400 字以内。

## R07 必改项处置（供核对）

1. 唯一必改项在本文件：R07 请求的「R06 处置概要」里「ORG（组织）1.6.1」等处未逐次括注。本轮请求为覆盖更新的新文本，已全文按写作规范自查（ORG（组织）、ISM（IOSA 标准手册）、LIKE（模糊查询）等逐次括注）。请核对本文件与 R07 报告落盘文本有无同类漏注。
2. 实现代码零改动：`git diff 0998f41...HEAD` 应只含 `.scratch/standard-import/` 下的评审工件。若发现任何实现代码变动，即为异常，请指出。

## 终轮说明（协议门槛）

按「连续两轮『通过』方可合并」：R06、R07 均为「有条件通过」不计入通过位。本轮 R08 若两轴均「通过」为第一个通过位；随后 R09 将对同一冻结 diff 做第二个确认轮。两轮通过后由用户确认合并。本轮无需提出新的建议项偏好——如实现代码仍无必改项，请给出「通过」并说明核对范围；如仍有必改项，如实列出。
