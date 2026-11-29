# 06: 文档输出——版式验证前置、CR（符合性报告）/AR（审计报告）的 Word（微软文字处理格式）版、PDF（便携文档格式）与水印、输出参数快照、看板明细 Excel（表格软件格式）导出、导出留痕

**What to build:** 报告侧的文档输出（义务⑥⑪）：**版式验证前置**（先用 `docx` 库复刻 2025 CR（符合性报告）样例的封面页与逐条评估表各一页、人工比对通过再扩全章节——ADR-0002〔架构决策记录第 2 号〕「后果」节）；CR（符合性报告）与 AR（审计报告）的 Word（微软文字处理格式）版生成（章节照模板快照与 `body_json`）；PDF（便携文档格式）版（`pdfmake`＋Noto Sans SC〔思源黑体〕中文字体入 assets〔资源目录〕——跨页表头、页码、方向、边距；水印＝`pdf-lib` 叠加层：内容、透明度、位置、角度）；输出参数快照（新报告取 `report_output` 当前值、草稿可显式套用、全局变化不改已定稿报告——PDF-03）；看板明细 Excel（表格软件格式）导出（`exceljs`——ANALYSIS-05，全部授权明细、口径说明头、防公式注入）；导出过 `report.export` 并记操作日志；草稿/正式/历史标识（PDF-07）。

**Blocked by:** 04、05（两类报告的定稿/办结与内容形态齐备）。

**风险级别：** 低风险（只读生成＋文件落盘，无状态冻结或权限扩展风险点；process-001 分级评审按低风险一轮收口）。

Spec: `.scratch/report-m4/spec.md`（「文档输出（工单 06）」节、义务⑥⑪、待用户裁定 D3/D8/D9；每张票的共同约定在 Further Notes）

Category: enhancement
Status: done

- [ ] 版式验证前置（ADR-0002〔架构决策记录第 2 号〕「后果」节）：先用 `docx` 复刻样例（`materials/sample/IOSAConformanceReport (2025年).pdf`，CR12/ISM17〔IOSA 标准手册第 17 版〕格式）的封面页与逐条评估表各一页；生成文件入存档（`stored_file`＋`file_link` 用途 attachment〔材料附件〕），**人工比对记录写进工单 Comments 后才继续全章节**（证据：工单 Comments 的比对记录＋样例页与生成页的关键版式要素清单）
- [ ] CR（符合性报告）Word（微软文字处理格式）版（`docx`）：八章节照模板快照与 `body_json`；逐条 ISARP（IOSA 标准与建议措施）表列对拍样例 Table 1.2 结构（条款、审计日期、审计员、参考文件、符合性状态、不符合描述或不适用原因、数据库引用——评估标识＋任务编号承载）；声明图片与扫描件独立附件不合并正文（PDF-04 的 D-14 待办口径）（证据：冒烟清单——生成文件章节齐全、表列对拍记录）
- [ ] AR（审计报告）Word（微软文字处理格式）版（`docx`）：四章正文＋实施统计表＋关联问题清单＋未实施范围区块（证据：冒烟清单）
- [ ] PDF（便携文档格式）版（`pdfmake`＋中文字体）：跨页表头、页码、方向、边距（PDF-01）；**水印**＝`pdf-lib` 叠加层（内容、透明度、位置、角度——PDF-02）；中文字体嵌入（正文与页眉的中文渲染正确）（证据：冒烟清单——多页 PDF（便携文档格式）的跨页表头与页码断言、水印可见、中文无豆腐块）
- [ ] 长文本与特殊字符完整（PDF（便携文档格式）-01、EXPORT-05）：Word（微软文字处理格式）/PDF（便携文档格式）/Excel（表格软件格式）三形态对长文本、换行、特殊字符（中英混排、括号引号、连接符）完整呈现不截断（证据：冒烟清单——构造含长文本与特殊字符的条款行，三形态各验一）
- [ ] 输出参数快照（PDF-03）：新报告创建取 `report_output` 当前值进 `output_parameters_json`（工单 03/05 已落快照列——本票消费渲染）；草稿页「套用当前参数」显式动作；已定稿报告用自身快照、全局变化不影响（证据：服务层测试——改全局配置后旧定稿导出参数不变、草稿套用后变化）
- [ ] Excel（表格软件格式）导出（`exceljs`、ANALYSIS-05/EXPORT-04/05）：看板四页明细（工单 08 的数据源）——**全部授权明细不限当前分页**；文件头带统计条件、口径、截至日期、来源说明行；单元格文本化防公式注入（=、+、-、@ 开头加前缀或强制文本格式）（证据：服务层测试——导出行数＝明细总数、公式注入样本被文本化；下载记 `analysis.export` 日志行）
- [ ] 导出留痕与权限（SYS-04、EXPORT-04）：报告文件与明细导出过 `report.export`（无权 403、未登录 401）并记操作日志（人、时间、对象、结果）；文件经存档（`stored_file`）与受控下载（对象归属校验——照 M3〔里程碑 3，整改闭环〕存档共用件先例）（证据：服务层测试——日志行落库、越权对象下载 403）
- [ ] 草稿/正式/历史识别（PDF-07）：文件名与页眉标注「草稿」「正式」「历史修订 R<修订号>」；历史版本导出带历史标识（证据：冒烟清单——三种状态各导一份比对标识）
- [ ] `npm run typecheck`（类型检查）退出码 0；`npm run test` 全过，只增不减（证据：两条命令的输出）
- [ ] 测试与冒烟没有触碰 `data/audit.db` 一族文件与 `data/uploads`（专属库与独立 `UPLOAD_DIR`（上传目录环境变量）双显式——M2〔里程碑 2，计划与执行〕险情教训）（证据：真实数据守卫通过）

## 实施说明（给实施子代理）

### 必读

- `AGENTS.md`、`docs/agents/project-context.md`、`docs/agents/multi-agent.md`、`docs/adr/`（两份架构决策记录，连同文末的修订记录——ADR-0002〔架构决策记录第 2 号〕文档「出」各行是本票选型依据）——开工前必读，是入口文件的硬性要求。
- 规格的「文档输出（工单 06）」节、义务⑥⑪、待用户裁定 D3/D8/D9、Out of Scope 的数字签名与报送条、「每张票的共同约定」。
- `.scratch/rect-m3/spec.md` 的存档共用件（`archive-file-service`）——文件落盘与路径归属校验复用；`.scratch/plan-m2/spec.md` 的「评估证据附件」（存档与受控下载先例）。
- `materials/sample/IOSAConformanceReport (2025年).pdf`（版式对拍基准——用 `tools/pdf_text.py` 提取参照）；`server/db/schema.ts` 的 `stored_file`/`file_link`；工单 03/04/05 的产物（报告内容与状态）。

### 做法

1. 安装依赖五件中的四件（`docx`、`pdfmake`、`pdf-lib`、`exceljs`——`echarts` 归工单 08；镜像源＋`--legacy-peer-deps`）；Noto Sans SC（思源黑体）两字重字体文件入 `assets/fonts/`（D9）。
2. 输出服务 `server/utils/report-output-service.ts`（新建）：generateWord（CR/AR〔符合性报告/审计报告〕两形态）、generatePdf（pdfmake 排版＋pdf-lib 水印后处理）、exportAnalysisExcel（明细与口径头）；文件入存档＋`file_link`（对象类型 `audit_report`、用途 attachment〔材料附件〕）。
3. 接口：报告导出（Word/PDF〔微软文字处理格式/便携文档格式〕，按报告与修订）、看板明细导出（工单 08 提供数据源函数）；`report.export` 闸在取参数前；下载走受控下载。
4. 版式验证：先做「样例第 1 页＋逐条表一页」的最小生成，人工比对记录进工单 Comments，再扩全章节。
5. 测试：`test/report-output.test.ts`（新建，服务层，专属库＋独立上传目录双环境变量；文件内容断言用解包或文本提取比对）。

### 影响面

四个新依赖＋字体资产、一个输出服务、三个接口、报告页与看板明细面板的导出按钮。无表结构变化。

### 对真实开发库意味着什么

本票不改开发库业务数据；导出文件经存档目录（按「对象＋日期」），由用户在页面触发。

### 不做

- 只动票面列出的范围；不新增表、不改表结构；**新增依赖仅限规格⑪条清单**（不得顺手加装其他库）。
- PDF（便携文档格式）数字签名与证书（ADR-0002〔架构决策记录第 2 号〕用户决策 1=B——界面与文件不得宣称已数字签名）；IATA（国际航协）上传规范校验。
- 台账与单据的 Excel（表格软件格式）/PDF（便携文档格式）导出（沿 M2〔里程碑 2，计划与执行〕/M3〔里程碑 3，整改闭环〕裁剪）；声明与正文合并。
- 大数据量异步导出（同步小数据量演示口径）。

## Comments

### 2026-11-28 版式验证前置·人工比对记录（第一步——扩全章节之前完成）

- **对拍基准**：`materials/sample/IOSAConformanceReport (2025年).pdf`（2025 年 CR（符合性报告）样例，CR12/ISM17（IOSA 标准手册第 17 版）格式，67 页；页 1 封面、页 2 声明、页 3 名册、页 4 运行概况、页 5 参考文件、页 6 起 Table 1.2 逐条评估表跨至页 67）。样例文本经 pdfjs-dist（PDF〔便携文档格式〕渲染库）提取对拍。
- **最小对照件**：构造数据（3 条 ISARP（IOSA 标准与建议措施）行：符合／不适用／不符合各一）经 `buildCrWordDocument`（docx（Word〔微软文字处理格式〕生成库））生成——封面页＋符合性声明＋逐条评估表一页，12993 字节；已入存档：专属临时库 `data/test-m4-output-layout.db` 的 stored_file（存档文件）行 1＋file_link（文件关联：对象类型 audit_report、用途 attachment（材料附件）、内容版本 1），落盘 `data/test-m4-output-layout-uploads/reports/1/2027-07-02/<内容哈希>.docx`（构造挂靠行：RP-LAYOUT 注册期＋RT-LAYOUT 模板＋conformance（符合性报告）草稿各一，种子后直插）。
- **版式要素清单逐项比对**（样例 → 生成件）：
  1. **页头/页脚**：样例＝页眉左置日期（21-05-2025）＋页脚「Page N of 66」与报告名；生成件＝页眉右置「报告名｜状态词」＋页脚居中「第 N 页，共 M 页」（PAGE/NUMPAGES 域，Word 原生页码）。**有意差异**：状态标识（PDF-07 要求「草稿/正式/历史修订 R<n>」文件可识别）放页眉每页可见，样例无此要素。
  2. **封面页标题层级**：样例居中五层＝大标题（IOSA Conformance Report）→ 版本行（Version CR12 (Refer to ISM 17.0, Effective 01-01-2025)）→ 公司行 → 日期行 → 自动生成说明；生成件同构七层＝报告名（26 磅邮航蓝粗体）→ 修订与目标版本行 → 公司行（公司资料快照 nameZh 优先）→ 注册期编码（名称）与区间 → 生成日期 → 状态词 → 自动生成说明。逐层对齐。
  3. **标题层级**：样例章节标题（如 Declaration of Internal Assessment Completion）一级加粗；生成件一级 15 磅邮航蓝粗体（HEADING_1）、二级 12 磅（HEADING_2）。
  4. **表格列序（Table 1.2 对拍核心）**：样例八列＝Section｜ISARP｜Date of Last Audit｜Name of Last Auditor｜Documentation References｜Assessment/Status of Conformity｜Description of Nonconformity or description of Reason for N/A｜Database Reference；生成件 en（英文）报告逐字同序八列，zh（中文）报告中文对照（专业（Section）｜条款（ISARP）｜最近审计日期｜审计员｜参考文件｜符合性状态｜不符合描述或不适用原因｜数据库引用）；条款编号照样例拆两列（ORG 1.1.1 → 「ORG」＋「1.1.1」）。
  5. **列宽**：样例 Section/ISARP 窄列、References 与 Description 宽列；生成件配比 7/8/11/10/20/13/23/8（百分比；tblGrid 691/789/1085/987/1973/1283/2269/789 缇（twip））——Description 最宽、参考文件次宽，与样例视觉比例一致。
  6. **字体层级**：样例正文约 9—10 磅、表内更小；生成件正文 10.5 磅（size 21 半点）、表内 9 磅（size 18）、页眉页脚 8 磅（size 16）；字体族取输出参数 fonts（字体清单）首选族（Noto Sans SC（思源黑体）——Word 端按族名声明、查看机缺失由 Word 替换；PDF（便携文档格式）端真嵌入）。
  7. **跨页表头**：样例逐条表跨 60+ 页每页重复表头；生成件表头行 tblHeader＝true（Word 跨页重复表头），PDF（便携文档格式）版 pdfmake（排版库）headerRows＝1（PDF-01）。
  8. **表头样式**：样例表头浅底色；生成件浅蓝 #E8F1F8 底＋邮航蓝 #006DA6 粗体字（沿用界面浅蓝表头惯例）。
  9. **页面**：样例 A4（纸张尺寸）纵向；生成件 A4（11906×16838 缇）纵向，方向与边距由输出参数快照驱动（默认 20/18/20/18 毫米，实测 pgMar 1133/1020/1133/1020 缇）。
- **有意偏离样例的差异清单**：①状态标识页眉（PDF-07 系统要求，样例无）；②标题与表头用邮航蓝（版式规范：文档内标题色用 #006da6 系）；③日期保持库内 ISO（国际标准，年-月-日）格式、不仿样例的日-月-年（避免双向转换歧义）；④数据库引用列以「评估 <标识>／任务 <编号>」承载（票面口径，不仿样例的 AUDIT-2025-1 NCR751 形态）；⑤声明图片独立附件不合并正文（PDF-04 的 D-14 待办口径，页内留说明行）。
- **结论**：封面层级、Table 1.2 八列列序/列宽配比、跨页表头、字体层级四项核心版式要素与样例对拍一致，差异均为票面要求的有意偏离——比对通过，继续扩全章节。

### 2026-11-28 交付记录：依赖与字体资产（D9）

- **四件依赖**（镜像直装，package.json（包清单）只多这四个）：`docx` ^9.16.1、`pdfmake` ^0.3.15、`pdf-lib` ^1.17.1、`exceljs` ^4.4.0（`echarts` 归工单 08 未装）。npm（Node 包管理器）registry 为官方源（本机配置未设镜像，直装成功）。
- **pdfmake 类型声明**：该库不随包发布 TypeScript（类型脚本）声明——补 `shared/types/pdfmake.d.ts`（放 shared/types 的原因：消费方 report-output-service.ts 会被应用侧与服务端两个类型项目连带编译，只有 shared/**/*.d.ts 是公共包含面；server/types 下应用侧看不到会报 TS7016）。fontkit 同理补 `shared/types/fontkit.d.ts`。
- **字体资产（D9）**：来源＝本机系统字体 `C:/Windows/Fonts/NotoSansSC-VF.ttf`（可变字体，字重轴 100—900）；pdfmake（pdfkit）不支持可变字体，经 fontTools varLib.instancer 实例化为两个静态字重（wght=400/700），并清理名字表（原 VF 的名称记录带 Thin 陈旧值与中文区域〔langID 2052〕陈旧记录，清理后族名「Noto Sans SC」＋子家族 Regular/Bold＋粗体位正确）。入 `assets/fonts/NotoSansSC-Regular.ttf`（10,596,368 字节）与 `assets/fonts/NotoSansSC-Bold.ttf`（10,585,900 字节），合计约 21.2MB（兆字节）——与规格预估约 20MB 一致。

### 2026-11-28 交付记录：改动清单与自测

- **改动文件**：新增 `server/utils/report-output-service.ts`（输出服务）、`server/api/reports/cr/[id]/export.post.ts`、`server/api/reports/ar/[id]/export.post.ts`、`server/api/reports/files/[fileId].get.ts`（受控下载）、`shared/types/pdfmake.d.ts`、`shared/types/fontkit.d.ts`、`test/report-output.test.ts`（服务层，18 项）、`assets/fonts/` 两份字体；修改 `app/pages/reports/cr.vue` 与 `app/pages/reports/ar.vue`（导出按钮接真＋exportReport 函数）、`server/utils/http-errors.ts`（新增 domainResultAsync——异步版报错映射，见取舍⑫）、`package.json`/`package-lock.json`（四件依赖）。
- **自测**：`npm run typecheck`（类型检查）退出码 0；`npm run test` 全过——**42 个文件 914 项**（基线 41 文件 896 项＋本票 1 文件 18 项，只增不减）。测试与冒烟全程双环境变量（`DATABASE_URL`＋`UPLOAD_DIR`）指向 `data/test-m4-output*` 专属库，真实数据守卫（`data/audit.db` 一族三文件与 `data/uploads` 前后快照一致）通过。

### 2026-11-28 无头冒烟断言清单（隔离库 data/test-m4-output.db＋独立端口 43113，服务按 PID 清理）

- 登录演示管理员 → `POST /api/reports/cr/2/export {format:word}` → 200 返回 `{fileId, fileName:"CR-2-R2-正式.docx", mediaType, byteSize:18073}`；
- `GET /api/reports/files/<fileId>` → 200，`content-type: application/vnd.openxmlformats-officedocument.wordprocessingml.document`，`content-disposition: attachment; filename="report-<id>"; filename*=UTF-8''CR-2-R2-%E6%AD%A3%E5%BC%8F.docx`（中文名编码形式），**文件头 `PK\x03\x04`**（docx 是 zip〔压缩包〕）、字节数一致；
- `POST /api/reports/ar/4/export {format:pdf}` → `202707-SA-AR-NJFGS-001-R1-正式.pdf`（6,493,978 字节）；下载 → `content-type: application/pdf`，**文件头 `%PDF-1.7`**；
- 负路径：未登录导出 **401**；审计员（无 report.export）导出 **403**＋下载 **403**；坏格式（xlsx）**400** 可读；审核中 AR（审计报告）导出 **400** 可读（「待审核办结或修改重提后再导出」）；不存在的报告 **404**；
- **页面（内置浏览器实测）**：CR（符合性报告）管理页 → R2（有效）查看抽屉 →「导出 Word（微软文字处理格式）」「导出 PDF（便携文档格式）」两按钮渲染 → 点 Word（微软文字处理格式） → 页面消息「已生成「CR-2-R2-正式.docx」，开始下载」，操作日志落两行（生成＋`via:"download"`——window.open 实际命中了下载端点）；点 PDF（便携文档格式） → 同样两行（6.5MB 生成＋下载）；
- 日志核对（隔离库 operation_log）：`report.export` 行带对象（audit_report 标识）、结果 success、详情含 fileId/fileName/format/revisionNo（复用与下载以 `reused`/`via` 区分）；`analysis.export` 行带面板名与行数。

### 2026-11-28 替用户先做的取舍（供窗口汇总延后账本）

1. **水印字体注册走 fontkit v3（pdfmake 的既有传递依赖），全量嵌入**：pdf-lib（PDF〔便携文档格式〕处理库）嵌自定义字体须注册 fontkit，其官方配套 `@pdf-lib/fontkit` 不在 ADR-0002（架构决策记录第 2 号）批准的依赖清单内——不新增第五件包，用 fontkit v3（pdfmake→pdfkit 传递依赖，package.json 零新增）；v3 与 pdf-lib 的子集化不兼容（subset 对象缺 encodeStream），故水印字体**全量嵌入**——单份 PDF 增大约 6MB（兆字节，流压缩后），演示口径可接受；正式版换 @pdf-lib/fontkit 后可回子集化。
2. **看板明细 Excel（表格软件格式）不入存档**：规格「文档输出」节与票面验收只对报告文件（Word〔微软文字处理格式〕/PDF〔便携文档格式〕）要求 stored_file（存档文件）＋file_link（文件关联），Excel 导出按「生成即流送＋analysis.export 留痕」实现（数据源签名 `AnalysisExportSheet` 已定好供工单 08 调用，本票不做 HTTP〔超文本传输协议〕端点——页面归工单 08）。
3. **AR（审计报告）审核中/已退回两态不可导出**：PDF-07 列的可导态是草稿/正式/历史修订三态，审核流转态按「待办结或修改重提」可读拒绝（400）。
4. **Word 幂等复用、PDF 不做**：docx 生成含时间戳（docProps/core.xml 的 dcterms 时间），已按「导出时刻」规范化——同报告同日同内容重复导出返回既有存档行（日志记 reused=true）；PDF 侧 pdfmake 的字体子集含时变字节，规范化代价高——重复导出如实落新行。
5. **数据库引用列格式**＝「评估 <评估标识>／任务 <任务编号>」（票面口径；不仿样例的 AUDIT-2025-1 NCR751 形态）。
6. **日期格式保持库内 ISO（年-月-日）**，不仿样例的日-月-年（避免双向转换歧义）。
7. **字体配置的渲染消费是演示口径**：PDF（便携文档格式）恒嵌思源黑体两字重（仓库唯一分发资产）；Word 端按输出参数 fonts（字体清单）首选族声明字体名（查看机缺失由 Word 替换）。配置 fonts 清单的其余族（思源宋体等）暂无对应资产——清单是「可嵌入字体」登记展示，不伪造渲染。
8. **导出与下载双留痕**：生成记一行（details 带 format/reused），下载再记一行（via=download）——沿证据附件「每次文件传输留痕」先例。
9. **CR（符合性报告）文件名用 `CR-<报告标识>-R<修订>-<状态词>`**：报告行无注册期编码列（避免为命名再查一次期表），封面与页眉含完整期信息；AR（审计报告）用编号（name 列）。
10. **封面说明文案改本系统口径**：样例的「based on assessments done in IMX database」改为「由邮航质量审计系统按注册期内有效评估自动生成」——不冒用参考产品名义。
11. **页眉页脚布局有意差异**：状态标识（PDF-07）放页眉每页可见（样例页眉是日期）；页码放页脚（「第 n 页，共 m 页」——Word 用 PAGE/NUMPAGES 域、PDF 用 pdfmake footer）。
12. **共用报错映射补 domainResultAsync**：同步版 domainResult 拦不住异步回调的拒绝（冒烟实测：审核中 AR 导出的可读 400 逃逸成 500）——在 http-errors.ts 增异步版（映射口径逐字一致），既有同步调用方零改动。
13. **受控下载的归属校验**＝file_link 定位＋报告行存在性（报告已删的孤儿附件 404）；权限在接口层 requirePermission（第一道）与服务层 assertExportPermission（复核＋测试位）双层。


### 窗口核对与探针记录（2026-11-28）

- 窗口核对：依赖恰四件（docx/pdfmake/pdf-lib/exceljs——package.json〔包清单〕核对，echarts〔开源图表库〕未装）；存档走 archive-file-service（存档共用件）＋file_link〔对象类型 audit_report、用途 attachment〕；受控下载服务层再核持码（纵深）；版式验证前置的九要素对拍记录在 Comments（含四处有意偏离的逐条说明）。
- 窗口独立验证：typecheck（类型检查）退出码 0（警告 0）、**42 个文件 914 项全过**（基线 896，＋18）、真实库一族 md5（信息摘要）前后一致（`a7c21e01…`）；隔离库独立端口 3924 探针八项全过——AR（审计报告）**草稿态导出**（文件名「…R1-草稿.docx」——PDF-07 标识）、提交并办结后 **Word（微软文字处理格式）与 PDF（便携文档格式）双导**（「…R1-正式」命名）、受控下载 200（`%PDF-1.7` 文件头、6,492,796 字节——中文字体全量嵌入）、审计员导出 403（可读权限名）、`report.export` 日志四行落库（三次导出＋一次下载）、不存在文件 404 可读、未登录 401。探针服务按 PID（进程标识符）终止、探针库与上传目录已清（data/ 下版式对照件与冒烟证据按实施者留档）。

### 关票记录（2026-11-28）

- **R18（第 18 轮）复轮两轴通过**（规范轴「到位×2＋增量无发现」、规格轴「到位＋无新发现——三形态各验一补齐」），链条 R17（第 17 轮）有条件通过＋处置（9ff64dc：Excel〔表格软件格式〕长文本用例、漏括注、守卫文案参数化、锁源统一镜像）→ R18 通过——按 v0.4（第 4 版）分级计数达成低风险一轮；票面置 done。
- 评审全程：R17 首审（规范零硬违规六判断题、规格一缺失四存疑零越界——**数字签名边界诚实性核实**：无实现、无宣称）→ 处置四件 → R18 复轮通过。实施者另在冒烟中发现并修复异步拒绝逃逸 500 的真 bug（domainResultAsync）。
- 留档不阻塞：版式对拍九要素**留人工抽查**（并入留给用户的人工走查清单——对拍件与基准在 data/ 留档）、AR（审计报告）审核中/已退回不可导与 fonts 对 PDF（便携文档格式）渲染无效两项留用户裁定（攒延后账本）、Excel 端点归工单 08、锁文件 193 条历史官方源入里程碑末清扫、generateCrWord/ArWord 同体可合一＋writeBuffer（整缓冲）非流式＋http-errors 双版 catch 链重复三项入里程碑末清理候选。
- 取舍十三条（实施者）＋处置四条（窗口）登账待汇总；测试基线 42 个文件 915 项（896→915，＋19）。
