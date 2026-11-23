# 评审请求 R01：foundation-m0（工单 01：48 表一次迁移落地+结构对拍）

- 评审范围：git diff c80ce44...HEAD（当前 HEAD：实施提交+工单记录两笔）
- 规格来源：.scratch/foundation-m0/spec.md、.scratch/foundation-m0/issues/01-schema-migration-parity.md
- 规范来源：docs/adr/（ADR-0001 演示技术选型）、docs/design/database-design.md（第 1.1 版，含第 5 节存储约定与第 11 节兼容说明）、GLOSSARY.md、AGENTS.md 写作规范
- 权威结构基准：docs/design/database-schema.sql（48 表建表参考脚本，python -I tools/verify_database_design.py 隔离校验 33 项通过）
- 实施摘要：server/db/schema.ts 全量 48 表定义；迁移 0006（40 新建+4 表重建保数据+2 列直加，生成物三处手工修正依据见工单 01 Comments）；test/schema-parity.test.ts 对拍 57 项（结构三维+行为抽查）；开发库副本演练数据无损
- 上一轮报告：首轮，无
- 输出：按协议第 5 节格式落盘 .scratch/foundation-m0/reviews/R01-review.md，每轴 400 字以内
