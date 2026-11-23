// Drizzle schema：标准侧五表（T1）+ 空迁移链验证表 + import_* 两表（T2 已建，T4 补发布留痕两列）
// 对齐设计文档 §6 与 spec「解析目标」九字段
import { sqliteTable, text, integer, uniqueIndex } from 'drizzle-orm/sqlite-core'

/** 迁移链路验证表（T0） */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value'),
})

/** 标准版本（如 Ed18R1 = ISM（IOSA 标准手册）第 18 版第 1 次修订） */
export const standardVersion = sqliteTable('standard_version', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // 显示编号，如 Ed18R1
  name: text('name').notNull(),
  status: text('status').notNull().default('draft'), // draft/published/historical
})

/** 专业（ORG（组织）/FLT（飞行）/…；CAB（客舱）带不适用标记，ITEM-05 适用范围另管） */
export const standardDiscipline = sqliteTable('standard_discipline', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // 如 ORG（组织）
  name: text('name').notNull(),
  notApplicable: integer('not_applicable', { mode: 'boolean' }).notNull().default(false),
})

/** 子部分（如 1.1 Management System Overview，解析时从表外标题捕获） */
export const standardSubsection = sqliteTable('standard_subsection', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  disciplineCode: text('discipline_code').notNull(),
  versionCode: text('version_code').notNull(),
  code: text('code').notNull(), // 1.1
  title: text('title').notNull(), // Management System Overview
})

/** 条款（audit_item）：(显示编号, 版本) 唯一——重复导入比对依据（ITEM-07） */
export const auditItem = sqliteTable('audit_item', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull(), // 如 ORG（组织）1.1.1
  versionCode: text('version_code').notNull(),
  disciplineCode: text('discipline_code').notNull(),
  subsectionCode: text('subsection_code').notNull(), // 1.1
  textEn: text('text_en').notNull(),
  textZh: text('text_zh'),
  translationStatus: text('translation_status').notNull().default('pending'), // D3：演示版只入库英文原文
  nature: text('nature').notNull(), // S（强制标准）/ RP（建议措施）
  markersJson: text('markers_json').notNull().default('[]'),
  actionsJson: text('actions_json').notNull().default('[]'),
  guidance: text('guidance'),
  maturityDesired: text('maturity_desired'),
  maturitySuitability: text('maturity_suitability'),
}, (t) => [
  uniqueIndex('uq_audit_item_code_version').on(t.code, t.versionCode),
])

/** 成熟度判据：一行一条 C 判据，三级分组（档名不入库、按 tierLevel 分组） */
export const maturityCriteria = sqliteTable('maturity_criteria', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  itemCode: text('item_code').notNull(),
  versionCode: text('version_code').notNull(),
  tierLevel: text('tier_level').notNull(), // Established/Mature/Leading
  seq: text('seq').notNull(), // C1..Cn
  text: text('text').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
})

/** 导入批次（T2）：文件/哈希/版本/导入人/时间/解析统计——ITEM-07 审计留痕 */
export const importBatch = sqliteTable('import_batch', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fileName: text('file_name').notNull(),
  fileHash: text('file_hash').notNull().unique(), // SHA-256（安全散列算法 256 位）
  versionCode: text('version_code').notNull(), // Ed18R1
  importer: text('importer').notNull().default('演示账号'), // 服务端给定，不取自客户端
  importTime: text('import_time').notNull(), // ISO（国际标准组织）8601 时间串
  status: text('status').notNull().default('parsed'), // parsed 已解析/published 已发布
  uploadPath: text('upload_path').notNull(), // 批次存档文件路径（入库时一次写入）
  statsJson: text('stats_json').notNull().default('{}'), // 四数字等解析统计
  // 发布留痕（T4，D4：确认记录入库）：发布时间与「已知悉未识别残余」勾选（无残余批次为空）
  publishTime: text('publish_time'),
  publishResidualAck: integer('publish_residual_ack', { mode: 'boolean' }),
})

/** 逐条解析结果（T2 建表，T3 校核状态流转、T4 发布消费） */
export const importItemResult = sqliteTable('import_item_result', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').notNull(),
  code: text('code').notNull(),
  subsectionCode: text('subsection_code').notNull(),
  confidence: text('confidence').notNull().default('ok'), // ok 正常/residual 有残余/structural 结构异常/incomplete 必填缺失
  parsedJson: text('parsed_json').notNull(), // 解析原值：入库后不再改动（留痕，人工校核的对照原值）
  revisedJson: text('revised_json'), // 人工修正后的完整九字段；为空 = 尚未修正
  sourceJson: text('source_json').notNull().default('[]'), // 条款主表内的原文段落行（校核台「左源文」）
  residualDispositionsJson: text('residual_dispositions_json').notNull().default('[]'), // 残余处置：补录到哪个字段 / 忽略及原因
  hasAnnex: integer('has_annex', { mode: 'boolean' }).notNull().default(false), // 条款主表含图片或嵌入对象（只标记，不提取内容，设计决策 D7）
  reviewStatus: text('review_status').notNull().default('pending'), // pending 待校核/confirmed 已确认/corrected 已修正
  reviewer: text('reviewer'),
  reviewedAt: text('reviewed_at'),
})
