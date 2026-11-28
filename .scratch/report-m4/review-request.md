# 评审请求 R17：report-m4 工单 06「文档输出」（实施首审——低风险票一轮；编号沿 R04—R16 续编）

- 评审范围：git diff f721840...282d6f6（当前 HEAD：282d6f6；固定点 f721840＝工单 05 关票簿记）——15 个文件＋4539 行（含字体二进制资产 21.2MB——评审读代码文件即可，字体不必逐字节看）：`server/utils/report-output-service.ts`（新建核心）、三个接口（CR〔符合性报告〕/AR〔审计报告〕导出＋受控下载）、`app/pages/reports/cr.vue`/`ar.vue` 导出按钮接真、`shared/types/` 两库最小类型声明、`http-errors.ts` 补 domainResultAsync、`test/report-output.test.ts`（18 项）、`assets/fonts/`（Noto Sans SC〔思源黑体〕两字重——D9）、package.json（依赖恰四件）、工单 Comments（版式对拍九要素记录＋取舍十三条）
- 规格来源：`.scratch/report-m4/spec.md`「文档输出（工单 06）」节（唯一依据）＋义务⑥⑪＋待用户裁定 D3/D8/D9（已裁定同意）；票面 `.scratch/report-m4/issues/06-document-output.md`（含 Comments 版式比对记录、取舍十三条——**评审轴请逐条独立判断，尤其：取舍①水印字体用 fontkit v3 传递依赖〔零新增包〕致 PDF 单份约＋6MB、取舍②Excel〔表格软件格式〕不入存档、取舍③AR 审核中/已退回不可导、取舍⑤ domainResultAsync**）
- 规范来源：`docs/adr/`（**两份——ADR-0002〔架构决策记录第 2 号〕文档「出」各行是选型直接依据：docx/pdfmake/pdf-lib/exceljs 演示必做、数字签名不做、版式对齐 2025 样例**）、`AGENTS.md` 写作规范、`server/db/schema.ts`、ADR-0001（架构决策记录第 1 号）「一个进程＋一个文件」形态
- 需求锚点：PDF-01/02/03/07（12.6 节——数字签名 PDF-05/06 属 Out of Scope）、EXPORT-04/05、REPORT-01 适用版本
- 契约：`getCrPreview`（章节装配——Word〔微软文字处理格式〕内容从这取不另写第二套）、`archive-file-service`（存档共用件）、`report_output` 配置、`report.export` 权限与日志动作
- 窗口验证记录（供抽查，不代替评审）：typecheck（类型检查）退出码 0（警告 0）、42 个文件 914 项全过（基线 896，＋18）、真实库一族 md5（信息摘要）前后一致、依赖恰四件（echarts〔开源图表库〕未装）、隔离库独立端口 3924 探针八项全过（草稿/正式双导、PDF〔便携文档格式〕头与 6.5MB 嵌字体、下载留痕四行、403/404/401）
- 上一轮报告：无（本票首审；低风险票一轮「通过」即关票）
- 输出：按协议第 5 节格式，结论三选一，每轴 400 字以内；评审发现须附 文件:行号＋引用原文
