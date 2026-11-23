# 评审请求 R02：foundation-m0（工单 01 返工复审）

- 评审范围：git diff c80ce44...HEAD（当前 HEAD：9444ac4；含首轮实现 ff1312b、工单记录 643e211、R01 返工 9444ac4）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/01-schema-migration-parity.md（含 R01 处置记录）
- 规范来源：docs/adr/、docs/design/database-design.md（第 1.1 版）、GLOSSARY.md、AGENTS.md 写作规范
- 权威结构基准：docs/design/database-schema.sql（隔离校验 33 项通过）
- 上一轮报告：reviews/R01-review.md（结论=需返工；五项必改：状态域约束补齐、漏落索引、对拍扩维度、缩写括注、演练比对范围定义——处置记录见工单 01 Comments 2026-11-23 R01 返工段）
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R02-review.md，每轴 400 字以内
