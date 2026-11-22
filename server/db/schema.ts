// Drizzle schema：标准侧五表（T1）+ 空迁移链验证表；import_* 两表在 T4 落地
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

/** 专业（ORG 组织/FLT 飞行/…；CAB 客舱带不适用标记，ITEM-05 适用范围另管） */
export const standardDiscipline = sqliteTable('standard_discipline', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  code: text('code').notNull().unique(), // ORG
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
  code: text('code').notNull(), // ORG 1.1.1
  versionCode: text('version_code').notNull(),
  disciplineCode: text('discipline_code').notNull(),
  subsectionCode: text('subsection_code').notNull(), // 1.1
  textEn: text('text_en').notNull(),
  textZh: text('text_zh'),
  translationStatus: text('translation_status').notNull().default('pending'), // D3：演示版只入库英文原文
  nature: text('nature').notNull(), // S 强制 / RP 建议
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
