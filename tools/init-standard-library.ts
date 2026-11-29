// 审计事项数据初始化（2026-11-30，UI（用户界面）对齐分支的审计事项核对）：把 ISM（IOSA 标准手册）Ed18 Rev1 的
// 8 个专业分册（materials/standards/ism-ed18-checklist/ 下的 .docx）走一遍正式的标准导入链，再生成标准检查单：
//   受控导入（存档＋散列＋解析） → 人工校核（批量确认：只确认「待校核且可确认」的条款，其余逐条报原因并中止）
//   → 发布入库（有残余时须全部处置，带「已知悉」确认） → 生成/更新标准检查单。
// 全部经服务层，不绕过任何业务校验；脚本只是替标准管理员把页面上的操作按同一顺序做一遍。
// 可重复运行：同一文件已导入过（按内容散列识别）就沿用那个批次；已发布的批次跳过；标准检查单生成本身幂等。
// 碰撞（同版本同专业已有不同内容的条款）不自动覆盖，报出后中止——覆盖要人看过差异报告再决定。
//
// 运行（仓库根目录）：npx tsx tools/init-standard-library.ts
//   DATABASE_URL 与 UPLOAD_DIR 必须显式给出：同属演练（都以 data/test- 开头）或同属真实（./data/audit.db 与
//   ./data/uploads，且另设 INIT_ALLOW_REAL_DATA=1——须经用户确认）。真实库先自行备份。
//   跑完在目标库上做一次检查点，让主文件自包含（预写日志旁文件随之消失）。
// 合规：解析全程是确定性代码规则（server/utils/ism-parser.ts），不把条款内容交给任何人工智能工具处理。
import { existsSync, readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { useDb } from '../server/db'
import { appUser, auditItem, checklist, importBatch, maturityCriteria } from '../server/db/schema'
import { importDocx, sha256Hex, splitStatsJson } from '../server/utils/import-service'
import { parseIsmDocx } from '../server/utils/ism-parser'
import { getPublishPreview, publishBatch } from '../server/utils/publish-service'
import { confirmMany } from '../server/utils/review-service'
import { standardChecklistStatus, syncStandardChecklists } from '../server/utils/standard-checklist-service'

// ---------- 运行保护：目标库与存档目录都必须显式给出，真实库另须确认开关 ----------
const strip = (value: string) => value.replace(/^\.\//, '')
const dbUrl = process.env.DATABASE_URL ? strip(process.env.DATABASE_URL) : ''
const uploadDir = process.env.UPLOAD_DIR ? strip(process.env.UPLOAD_DIR) : ''
const rehearsal = dbUrl.startsWith('data/test-') && uploadDir.startsWith('data/test-')
const real = process.env.INIT_ALLOW_REAL_DATA === '1' && dbUrl === 'data/audit.db' && uploadDir === 'data/uploads'
if (!rehearsal && !real) {
  console.error(
    '拒绝运行：DATABASE_URL 与 UPLOAD_DIR 必须显式给出，且同属演练（都指向 data/test- 前缀）'
    + '或同属真实（./data/audit.db 与 ./data/uploads，并另设 INIT_ALLOW_REAL_DATA=1——须经用户确认）。',
  )
  process.exit(2)
}
if (!existsSync('server/db/schema.ts')) {
  console.error('拒绝运行：请在仓库根目录运行（当前目录下找不到 server/db/schema.ts）。')
  process.exit(2)
}

const SOURCE_DIR = 'materials/standards/ism-ed18-checklist'
/** 8 个专业分册，按需求说明书 2.4 节的专业顺序；intro/doc/lep 三个说明性分册没有条款，不导入 */
const MANUALS = ['org', 'flt', 'dsp', 'mnt', 'cab', 'grh', 'cgo', 'sec'] as const
const VERSION = 'Ed18R1'

const db = useDb(process.env.DATABASE_URL)
const mode = real ? '真实开发库' : '演练副本'
const log = (step: string, detail: string) => console.log(`[${mode}] ${step}：${detail}`)
const fail = (message: string): never => { throw new Error(message) }

const [actor] = db.select({ id: appUser.id, account: appUser.account, displayName: appUser.displayName, status: appUser.status })
  .from(appUser).where(eq(appUser.account, 'admin')).limit(1).all()
if (!actor || actor.status !== 'active') fail('演示管理员账号 admin 不存在或不在用——请先在目标库上跑种子')
const ACTOR = actor!
const reviewer = { name: ACTOR.displayName ?? ACTOR.account, userId: ACTOR.id }

async function main(): Promise<void> {
  const rows: string[] = []
  for (const key of MANUALS) {
    const file = `${SOURCE_DIR}/ism-${key}-en.docx`
    if (!existsSync(file)) fail(`找不到分册文件 ${file}`)
    const name = file.split('/').pop()!

    // ① 受控导入：同一文件（按内容散列）已导入过就沿用那个批次
    const imported = await importDocx(name, readFileSync(file), {
      versionCode: VERSION, importer: reviewer.name, importerUserId: ACTOR.id,
    })
    const batchId = imported.status === 'created' ? imported.batchId! : imported.existing!.id
    const [batch] = db.select().from(importBatch).where(eq(importBatch.id, batchId)).limit(1).all()
    if (!batch) fail(`批次 ${batchId} 读不到`)
    if (batch!.status === 'published') {
      log(key.toUpperCase(), `已发布过（批次 ${batchId}，${batch!.publishTime}），跳过`)
      rows.push(`${key.toUpperCase()} 批次 ${batchId} 已发布（沿用）`)
      continue
    }
    log(key.toUpperCase(), `${imported.status === 'created' ? '新导入' : '沿用已导入'}批次 ${batchId}`)

    // ② 人工校核：批量确认；有任何一条不能确认就中止（不跳过、不静默）
    const confirmed = confirmMany(batchId, reviewer)
    if (!confirmed) fail(`批次 ${batchId} 不存在`)
    if (confirmed!.skipped.length)
      fail(`批次 ${batchId} 有 ${confirmed!.skipped.length} 条不能确认：${confirmed!.skipped.slice(0, 5).map((s) => `${s.code}（${s.reason}）`).join('；')}`)

    // ③ 发布入库：残余须已全部处置；有残余时带「已知悉」确认（与页面上勾选同义）
    const preview = getPublishPreview(batchId)
    if (!preview) fail(`批次 ${batchId} 的发布预览读不到`)
    if (!preview!.ready) fail(`批次 ${batchId} 还不能发布：${preview!.blockers.join('；')}`)
    const outcome = publishBatch(batchId, { residualAcknowledged: preview!.residualRows > 0 })
    if (outcome.status === 'collision')
      fail(`批次 ${batchId} 与现行条款有 ${outcome.diff?.conflicts ?? '?'} 条内容冲突——不自动覆盖，请到标准导入页看差异报告后决定`)
    const s = outcome.summary!
    log(key.toUpperCase(), `发布完成：条款 ${s.itemsPublished} 条、判据 ${s.criteriaRows} 行、子部分 ${s.subsections} 个`)
    rows.push(`${key.toUpperCase()} 批次 ${batchId}：条款 ${s.itemsPublished}、判据 ${s.criteriaRows}、子部分 ${s.subsections}`)
  }

  // ③b 补章节级表：2026-11-30 之前导入的批次没有存章节级表（条款详情按表号引用要用）。读批次原件存档重新解析、
  //     只补章节级表，不动条款与统计；原件按内容散列核对，对不上就不补（存档缺失时退而用 materials/ 下同散列的分册）
  for (const b of db.select().from(importBatch).where(eq(importBatch.versionCode, VERSION)).all()) {
    const parsed = JSON.parse(b.statsJson) as Record<string, unknown>
    if ('chapterTables' in parsed) continue
    const candidate = [b.uploadPath, `${SOURCE_DIR}/${b.fileName}`]
      .find((f) => f && existsSync(f) && sha256Hex(readFileSync(f)) === b.fileHash)
    if (!candidate) {
      log('补章节级表', `批次 ${b.id}（${b.fileName}）找不到散列一致的原件，跳过`)
      continue
    }
    const { chapterTables } = await parseIsmDocx(readFileSync(candidate))
    db.update(importBatch).set({ statsJson: JSON.stringify({ ...splitStatsJson(b.statsJson).stats, chapterTables }) })
      .where(eq(importBatch.id, b.id)).run()
    log('补章节级表', `批次 ${b.id}（${b.fileName}）补 ${chapterTables.length} 张（原件 ${candidate}）`)
  }

  // ④ 生成/更新标准检查单（幂等：已存在且组成未变的不动，组成或内容变了的出新版本）
  const synced = syncStandardChecklists(db, ACTOR, new Date().toISOString())
  const status = standardChecklistStatus(db)
  log('标准检查单', `新建 ${synced.created}、换版 ${synced.updated}、未变 ${synced.unchanged}；${JSON.stringify(status)}`)

  // ⑤ 落库核对
  const count = (t: { id: unknown }) => (db.select({ id: t.id }).from(t as never) as { all: () => unknown[] }).all().length
  const items = db.select({ discipline: auditItem.disciplineCode }).from(auditItem).where(eq(auditItem.versionCode, VERSION)).all()
  const byDiscipline = Object.entries(items.reduce<Record<string, number>>((acc, r) => {
    acc[r.discipline] = (acc[r.discipline] ?? 0) + 1
    return acc
  }, {})).map(([k, v]) => `${k} ${v}`).join('、')
  const driver = (db as unknown as { $client: { pragma(source: string, options?: { simple?: boolean }): unknown } }).$client
  const integrity = driver.pragma('integrity_check', { simple: true })
  const fkViolations = (driver.pragma('foreign_key_check') as unknown[]).length
  if (integrity !== 'ok' || fkViolations) fail(`完整性检查未通过：${String(integrity)}，外键违例 ${fkViolations} 条`)
  driver.pragma('wal_checkpoint(TRUNCATE)')
  log('落库核对', `条款 ${items.length} 条（${byDiscipline}）；成熟度判据 ${count(maturityCriteria)} 行；检查单 ${count(checklist)} 张；完整性通过、外键零违例`)
  for (const r of rows) console.log(`  · ${r}`)
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(`[${mode}] 审计事项初始化失败：`, error instanceof Error ? error.message : error)
  process.exit(1)
})
