# 评审请求 R05：rect-m3 工单 01 台账地基（复轮确认）

- 评审范围：R04 评审对象为 3f26033（diff 文件 `C:\Users\zkjtAdmin\AppData\Local\Temp\m3-01-r04-diff.txt`）；本轮增量＝3f26033...HEAD 的处置提交（R04 报告落盘＋六条必改处置，处置清单见 `reviews/R04-review.md` 的结论与 Comments）
- 规格来源／规范来源：同 R04
- 上一轮报告：`.scratch/rect-m3/reviews/R04-review.md`（有条件通过：规范轴两代码硬违规＋簿记漏注；规格轴零缺失零越界、存疑②条款筛选）
- 输出：按协议第 5 节格式，窄任务书（核实处置与增量、确认无新问题）
- 复轮要点（供核实）：①index.get.ts 改 http-query 共用件（数组视为没传——共用约定本身）；②条款筛选转义（照 item-library-service 先例）＋锚定 `"displayNo":"` 前缀匹配＋反向断言回归用例——**clauseNo 语义由「任意包含」收紧为「displayNo 前缀匹配」（层级编号前缀即子项检索），请确认此口径**；③issue-labels.ts 词表收拢、页面直导；④窗口直改三条（seed 注释、簿记补注、evidence.download 描述衔接口径）
