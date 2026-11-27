// 评估证据附件服务的服务层测试（M2（里程碑 2，计划与执行）工单 06）。
// 覆盖票面验收里服务层能验的各条：
// - 上传：仅该检查项当前分工人（非分工人含负责人与管理员 403——EvidenceDenied）、实例未锁定时可传；
//   文件入存档根目录下「对象＋日期」子目录（assessments/<实例标识>/<年-月-日>/）、元数据入 stored_file
//   （哈希、大小、类型、上传人、时间）、关联入 file_link（对象类型 assessment、用途 evidence、
//   内容修订＝检查项当前 updated_revision）；上传即锁版（first_filled_at 写入并转 filling——D8，服务层证据）；
//   已锁版二次上传不重复写 first_filled_at；
// - 类型与大小限制：白名单（PNG（便携式网络图形）等图片与 PDF（便携文档格式）、Office（办公软件格式）文档），
//   单文件不超过 20MB（兆字节）；类型不符、超限、空文件各得 400 并说明；扩展名兜底推类型（multipart（多部分表单）
//   类型为空或通用二进制流时按扩展名）；
// - 清单与移除：清单带文件名、类型（含中文名）、大小、上传人、上传时间；未锁定时分工人可移除关联
//   （file_link 行删除，文件本体与 stored_file 元数据保留——不物理删）；非分工人移除被拒；
// - 提交后只读：实例 submitted 后上传与移除得 400（复核通过不更正——domain-002 第 7 条）；退回补充（returned）
//   可再传；已撤回（withdrawn）与已调减（scope_status=reduced）的实例拒传（取舍记工单 Comments）；
// - 预览与下载的受控打开（D16）：任务成员或持 plan.write 可打开；非任务成员（持 evidence.download 也一样）403
//   并带被拒的评估行标识；存档路径越界与文件缺失 404；没有证据关联的文件 404。
// 业务事件：上传、移除各记一条（对象类型 checklist_execution）。
//
// 隔离：全程只用本文件专属的隔离库 data/test-m2-evidence.db 与存档目录 data/test-m2-evidence-uploads
//（先清旁文件再建，跑完整条迁移链并装入种子；连库经 DATABASE_URL 显式指向专属库），
// 不触碰真实开发库 data/audit.db 一族文件与真实存档 data/uploads；结束时比对两者前后状态。
// 前置数据照工单 04 的下发链构造：发布真实 ORG（组织）分册并生成标准检查单 → 建批次（2 张预挂行）走完审批发布
// → 任务、成员、负责人 → 下发 2 行得 2 个实例（ex11 负责人史国向、ex12 负责人张志明）。
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { useDb } from '../server/db'
import { seed } from '../server/db/seed'
import {
  appUser, assessment, businessEvent, checklist, checklistExecution, checklistVersion, fileLink, organization, planChecklist, storedFile,
} from '../server/db/schema'
import { importDocx } from '../server/utils/import-service'
import { confirmMany } from '../server/utils/review-service'
import { publishBatch as publishStandardBatch } from '../server/utils/publish-service'
import { syncStandardChecklists } from '../server/utils/standard-checklist-service'
import { createBatch, publishPlanBatch, reviewBatch, setPlanChecklists, submitBatch, upsertEntry } from '../server/utils/plan-service'
import { assignOwner, dispatch, ensureTask, setMembers, updateSchedule } from '../server/utils/task-dispatch-service'
import { EVIDENCE_MAX_BYTES } from '../server/utils/archive-file-service'
import {
  EvidenceDenied, EvidenceNotFound, EvidenceRejected, listEvidence, openEvidence,
  removeEvidence, uploadEvidence,
} from '../server/utils/evidence-service'
import { chinaDateOf } from '#shared/utils/china-date'
import { createTestIsolation } from './helpers/test-isolation'

const repoRoot = join(import.meta.dirname, '..')
// 相对路径（正斜杠）：隔离辅助的白名单按前缀字符串比对
const TEST_DB = 'data/test-m2-evidence.db'
const UPLOADS = 'data/test-m2-evidence-uploads'
const REAL_UPLOADS = 'data/uploads'
const REAL_DB = 'data/audit.db'
const GOLDEN_DOCX = join(repoRoot, 'materials/standards/ism-ed18-checklist/ism-org-en.docx')

// 测试隔离辅助（白名单前缀 data/test-m2-evidence）：真实数据的快照与指纹在 afterAll 里比对
const { snapshot, fileStamp } = createTestIsolation('data/test-m2-evidence')
const realUploadsBefore = snapshot(REAL_UPLOADS)
const realDbBefore = fileStamp(REAL_DB)

// 专属库先清后建（库、预写日志、共享内存三个文件一起清），跑完整条迁移链并装入种子；
// 连库命令一律显式指向专属库——服务内部经 useDb() 取 DATABASE_URL
mkdirSync(join(repoRoot, 'data'), { recursive: true })
for (const f of [TEST_DB, `${TEST_DB}-wal`, `${TEST_DB}-shm`]) {
  if (existsSync(f)) rmSync(f)
}
rmSync(UPLOADS, { recursive: true, force: true })
process.env.DATABASE_URL = TEST_DB
process.env.UPLOAD_DIR = UPLOADS
const sqlite = new Database(TEST_DB)
sqlite.pragma('foreign_keys = ON')
migrate(drizzle(sqlite), { migrationsFolder: join(repoRoot, 'server/db/migrations') })
const db = useDb(TEST_DB)
seed(db, '2026-11-25T00:00:00.000Z')

afterAll(() => {
  sqlite.close()
  // 测试期间真实存档目录与开发库不应被创建、删除或改写
  expect(snapshot(REAL_UPLOADS)).toEqual(realUploadsBefore)
  expect(fileStamp(REAL_DB)).toBe(realDbBefore)
})

// 操作人与分工人（种子账号）：史国向（ex11 负责人，任务成员）、张志明（ex12 负责人，任务成员）、
// 何佳（非本任务的审计员——持 evidence.download 权限码，但不在任务成员里，D16 的范围用例）、
// 演示管理员（持 plan.write——不是成员也能打开，范围用例的另一面）。
const adminId = (sqlite.prepare('select id from app_user where account = ?').get('admin') as { id: number }).id
const ACTOR = { id: adminId, account: 'admin', displayName: '演示管理员' }
const userIdByAccount = (account: string) => {
  const [row] = db.select({ id: appUser.id }).from(appUser).where(eq(appUser.account, account)).limit(1).all()
  if (!row) throw new Error(`用户 ${account} 不存在`)
  return row.id
}
const actorOf = (account: string): { id: number; account: string; displayName: string } => {
  const id = userIdByAccount(account)
  const [row] = db.select({ displayName: appUser.displayName }).from(appUser).where(eq(appUser.id, id)).limit(1).all()
  return { id, account, displayName: row?.displayName ?? account }
}
const SHI = actorOf('shiguoxiang')
const ZHANG = actorOf('zhangzhiming')
const HEJIA = actorOf('hejia')
const NOW = '2026-11-26T08:00:00.000Z' // 中国时区 2026-11-26 16:00；存档日期目录＝2026-11-26
const TODAY = chinaDateOf(NOW)

// ---------- 公共小助手 ----------

const orgIdByCode = (code: string) => {
  const [row] = db.select({ id: organization.id }).from(organization).where(eq(organization.code, code)).limit(1).all()
  if (!row) throw new Error(`组织 ${code} 不存在`)
  return row.id
}
/** 标准检查单（编号如 ORG（组织）1.1）的标识与其当前生效版本 */
const stdChecklist = (code: string) => {
  const [cl] = db.select().from(checklist).where(eq(checklist.code, code)).limit(1).all()
  if (!cl) throw new Error(`检查单 ${code} 不存在`)
  const [ver] = db.select().from(checklistVersion)
    .where(and(eq(checklistVersion.checklistId, cl.id), eq(checklistVersion.status, 'effective'))).limit(1).all()
  if (!ver) throw new Error(`检查单 ${code} 没有生效版本`)
  return { id: cl.id, versionId: ver.id, revisionNo: ver.revisionNo }
}
const reloadExecution = (executionId: number) => {
  const [row] = db.select().from(checklistExecution).where(eq(checklistExecution.id, executionId)).limit(1).all()
  if (!row) throw new Error(`实例 ${executionId} 不存在`)
  return row
}
const itemRow = (executionId: number) =>
  db.select().from(assessment).where(eq(assessment.executionId, executionId)).all()
  .filter((r) => r.isActive).sort((a, z) => a.sortOrder - z.sortOrder)[0]!
const eventsOf = (objectType: string, objectId: number, action: string) =>
  db.select().from(businessEvent)
    .where(and(eq(businessEvent.objectType, objectType), eq(businessEvent.objectId, objectId), eq(businessEvent.action, action))).all()
/** 一份小型 PNG（便携式网络图形）形状的字节（服务按媒体类型与扩展名判白名单，不验图片内容） */
const pngBytes = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

// ---------- 数据准备：发布真实分册、生成标准检查单、批次与下发链（照工单 04 的构造） ----------

const NJ = 'NJFGS' // 南京分公司
let ex11 = 0
let ex12 = 0

beforeAll(async () => {
  const out = await importDocx('ism-org-en.docx', readFileSync(GOLDEN_DOCX), ACTOR)
  confirmMany(out.batchId!, { name: '演示管理员', userId: adminId })
  expect(publishStandardBatch(out.batchId!, {}).status).toBe('published')
  expect(syncStandardChecklists(db, ACTOR, NOW).created).toBe(22)

  // 主链批次（2027-03）：E1 南京 SA（系统审计）ORG（组织），预挂 2 张标准检查单
  const batchId = createBatch(db, ACTOR, { planYear: 2027, name: '2027 年度审计计划（证据）' }, NOW).batchId
  const e1Id = upsertEntry(db, ACTOR, {
    sourceType: 'annual', batchId, name: '2027 南京系统审计（证据）', auditedUnitId: orgIdByCode(NJ),
    auditType: 'SA', disciplineCodes: ['ORG'], plannedMonthFrom: '2027-03', plannedMonthUntil: '2027-03',
    proposedLeaderId: SHI.id,
  }, NOW).entryId
  setPlanChecklists(db, ACTOR, e1Id, [
    { checklistId: stdChecklist('ORG 1.1').id },
    { checklistId: stdChecklist('ORG 1.2').id },
  ], NOW)
  submitBatch(db, ACTOR, batchId, NOW)
  reviewBatch(db, ACTOR, batchId, { decision: 'approve' }, NOW)
  publishPlanBatch(db, ACTOR, batchId, NOW)
  const rows = db.select().from(planChecklist).where(eq(planChecklist.planEntryId, e1Id)).orderBy(planChecklist.id).all()
  const row11 = rows[0]!.id
  const row12 = rows[1]!.id

  // 任务、成员、负责人与下发（史国向管 ORG（组织）1.1、张志明管 ORG（组织）1.2——两人都有 ORG（组织）授权）
  const taskId = ensureTask(db, ACTOR, e1Id, NOW).taskId
  setMembers(db, ACTOR, taskId, [SHI.id, ZHANG.id], NOW)
  updateSchedule(db, ACTOR, taskId, {
    leaderId: SHI.id,
    dates: { [String(row11)]: '2027-03-10', [String(row12)]: '2027-03-11' },
  }, NOW)
  assignOwner(db, ACTOR, taskId, row11, SHI.id, NOW)
  assignOwner(db, ACTOR, taskId, row12, ZHANG.id, NOW)
  expect(dispatch(db, ACTOR, taskId, [row11, row12], NOW).dispatchedCount).toBe(2)
  ex11 = db.select({ id: checklistExecution.id }).from(checklistExecution)
    .where(eq(checklistExecution.planChecklistId, row11)).limit(1).all()[0]!.id
  ex12 = db.select({ id: checklistExecution.id }).from(checklistExecution)
    .where(eq(checklistExecution.planChecklistId, row12)).limit(1).all()[0]!.id
})

// ———————————————— 上传（工单 06 验收第 1、2、5 条） ————————————————

describe('工单 06：上传（分工人、锁定、存档目录、stored_file＋file_link、锁版）', () => {
  it('主链：分工人上传 PNG（便携式网络图形）→ 视图、stored_file 与 file_link（对象类型 assessment、用途 evidence、内容修订）、存档「对象＋日期」目录落位', () => {
    const item = itemRow(ex12)
    const bytes = pngBytes()
    const saved = uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '现场照片.png', mediaType: 'image/png', data: Buffer.from(bytes),
    }, NOW)
    expect(saved).toMatchObject({
      fileName: '现场照片.png', mediaType: 'image/png', mediaTypeLabel: 'PNG（便携式网络图形）图片',
      byteSize: bytes.length, uploadedByName: '张志明', contentRevision: item.updatedRevision,
    })
    // stored_file：哈希、大小、类型、上传人、时间
    const [fileRow] = db.select().from(storedFile).where(eq(storedFile.id, saved.fileId)).all()
    expect(fileRow).toMatchObject({ originalName: '现场照片.png', mediaType: 'image/png', byteSize: bytes.length, uploadedBy: ZHANG.id, uploadedAt: NOW, status: 'available' })
    expect(fileRow!.fileHash).toHaveLength(64)
    // file_link：对象类型 assessment、用途 evidence、内容修订＝检查项当前 updated_revision
    const [linkRow] = db.select().from(fileLink).where(eq(fileLink.id, saved.fileLinkId)).all()
    expect(linkRow).toMatchObject({ fileId: saved.fileId, objectType: 'assessment', objectId: item.id, usage: 'evidence', contentRevision: item.updatedRevision, createdBy: ZHANG.id })
    // 存档「对象＋日期」目录：assessments/<实例标识>/<年-月-日>/<哈希>.<扩展名>
    expect(fileRow!.storagePath).toBe(`assessments/${ex12}/${TODAY}/${fileRow!.fileHash}.png`)
    expect(existsSync(`${UPLOADS}/${fileRow!.storagePath}`)).toBe(true)
    expect(readFileSync(`${UPLOADS}/${fileRow!.storagePath}`)).toEqual(Buffer.from(bytes))
    // 业务事件：evidence_uploaded（对象类型 checklist_execution）
    const [event] = eventsOf('checklist_execution', ex12, 'evidence_uploaded')
    expect(JSON.parse(event!.contentSnapshotJson!)).toMatchObject({ itemKey: item.itemKey, fileName: '现场照片.png', byteSize: bytes.length })
  })

  it('同内容二传被拒（R17（第 17 轮）补）：同实例同日同内容撞 storage_path 唯一索引前先给可读 400，不产生第二行', () => {
    const item = itemRow(ex12)
    const bytes = [3, 1, 4, 1, 5, 9, 2, 6] // 与此前用例的字节不同——同日同实例不撞它们的 storage_path
    const first = uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '首传.png', mediaType: 'image/png', data: Buffer.from(bytes),
    }, '2026-11-26T10:00:00.000Z')
    // 同日同内容（换文件名也一样）：先撞服务层守卫，给可读原因带首次上传的文件名
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '重传副本.png', mediaType: 'image/png', data: Buffer.from(bytes),
    }, '2026-11-26T10:05:00.000Z')).toThrow(/相同内容的文件已上传过（首次上传的文件名「首传.png」）/)
    // stored_file 同路径仍只有一行（守卫生效，未走到唯一索引）
    const [fileRow] = db.select().from(storedFile).where(eq(storedFile.id, first.fileId)).all()
    const samePath = db.select({ id: storedFile.id }).from(storedFile)
      .where(eq(storedFile.storagePath, fileRow!.storagePath)).all()
    expect(samePath).toHaveLength(1)
    // 清理本用例的落库与落盘（不污染后续清单/移除用例的计数）
    db.delete(fileLink).where(eq(fileLink.id, first.fileLinkId)).run()
    db.delete(storedFile).where(eq(storedFile.id, first.fileId)).run()
    rmSync(`${UPLOADS}/${fileRow!.storagePath}`, { force: true })
  })

  it('上传即锁版（D8）：first_filled_at 写入、not_started 转 filling；已锁版二次上传不重复写', () => {
    let execution = reloadExecution(ex12)
    expect(execution.firstFilledAt).toBe(NOW) // 首次实质填写＝上传成功
    expect(execution.status).toBe('filling')
    // 二次上传：first_filled_at 不被覆盖
    const item = itemRow(ex12)
    uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '第二张照片.jpg', mediaType: 'image/jpeg', data: Buffer.from([9, 8, 7]),
    }, '2026-11-26T09:00:00.000Z')
    execution = reloadExecution(ex12)
    expect(execution.firstFilledAt).toBe(NOW)
  })

  it('类型与大小限制：白名单外 400、超 20MB（兆字节）400、空文件 400；multipart（多部分表单）类型为空时按扩展名兜底', () => {
    const item = itemRow(ex12)
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '程序.exe', mediaType: 'application/octet-stream', data: Buffer.from([1]),
    }, NOW)).toThrow(EvidenceRejected)
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '未知.dat', data: Buffer.from([1]),
    }, NOW)).toThrow(/不支持的证据类型/)
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '大文件.png', mediaType: 'image/png', data: Buffer.alloc(EVIDENCE_MAX_BYTES + 1),
    }, NOW)).toThrow(/20MB（兆字节）/)
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '空文件.png', mediaType: 'image/png', data: Buffer.alloc(0),
    }, NOW)).toThrow(/空文件/)
    // 扩展名兜底：multipart 类型空（Blob（二进制大对象）无类型）也能按 .pdf（便携文档格式）收下
    const saved = uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '检查记录.pdf', data: Buffer.from([1, 2, 3]),
    }, NOW)
    expect(saved.mediaType).toBe('application/pdf')
    expect(saved.mediaTypeLabel).toBe('PDF（便携文档格式）文档')
  })

  it('仅该检查项的当前分工人可传：负责人（他人）与管理员 403（EvidenceDenied，可读原因）', () => {
    const item = itemRow(ex12)
    for (const actor of [SHI, ACTOR]) {
      expect(() => uploadEvidence(db, actor, ex12, item.itemKey, {
        originalName: '他传.png', mediaType: 'image/png', data: Buffer.from([1]),
      }, NOW)).toThrow(EvidenceDenied)
      expect(() => uploadEvidence(db, actor, ex12, item.itemKey, {
        originalName: '他传.png', mediaType: 'image/png', data: Buffer.from([1]),
      }, NOW)).toThrow(/当前分工人/)
    }
  })

  it('清单：文件名、类型（中文名）、大小、上传人、上传时间；移除关联：分工人可移、本体与元数据保留（不物理删）、非分工人被拒、记事件', () => {
    const item = itemRow(ex12)
    const list = listEvidence(db, ex12, item.itemKey)
    expect(list.length).toBe(3) // 现场照片.png＋第二张照片.jpg＋检查记录.pdf
    expect(list[0]).toMatchObject({ fileName: '现场照片.png', mediaTypeLabel: 'PNG（便携式网络图形）图片', uploadedByName: '张志明', uploadedAt: NOW })
    expect(list[1]!.mediaTypeLabel).toBe('JPG（联合图像专家组格式）图片')
    // 移除第二张（分工人本人）：file_link 行删除；stored_file 与文件本体保留
    const victim = list[1]!
    expect(removeEvidence(db, ZHANG, victim.fileLinkId, NOW)).toEqual({ removed: true })
    expect(db.select().from(fileLink).where(eq(fileLink.id, victim.fileLinkId)).all()).toHaveLength(0)
    const [keptFile] = db.select().from(storedFile).where(eq(storedFile.id, victim.fileId)).all()
    expect(keptFile).toBeDefined()
    expect(existsSync(`${UPLOADS}/${keptFile!.storagePath}`)).toBe(true)
    expect(listEvidence(db, ex12, item.itemKey).length).toBe(2)
    // 非分工人移除被拒
    expect(() => removeEvidence(db, SHI, list[0]!.fileLinkId, NOW)).toThrow(EvidenceDenied)
    // 记 evidence_removed 事件
    const [event] = eventsOf('checklist_execution', ex12, 'evidence_removed')
    expect(JSON.parse(event!.contentSnapshotJson!)).toMatchObject({ itemKey: item.itemKey, fileName: '第二张照片.jpg' })
  })
})

// ———————————————— 状态闸与受控打开（工单 06 验收第 6、8 条） ————————————————

describe('工单 06：提交后只读、撤回与调减拒传、受控打开（任务成员或 plan.write）', () => {
  it('提交后只读：submitted 后上传与移除 400（复核通过不更正）；退回补充（returned）可再传', () => {
    db.update(checklistExecution).set({ status: 'submitted' }).where(eq(checklistExecution.id, ex12)).run()
    const item = itemRow(ex12)
    expect(() => uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '锁定后.png', mediaType: 'image/png', data: Buffer.from([1]),
    }, NOW)).toThrow(/已提交待复核.*只读/)
    expect(() => removeEvidence(db, ZHANG, listEvidence(db, ex12, item.itemKey)[0]!.fileLinkId, NOW)).toThrow(/只读/)
    // 退回补充：可再传
    db.update(checklistExecution).set({ status: 'returned' }).where(eq(checklistExecution.id, ex12)).run()
    const again = uploadEvidence(db, ZHANG, ex12, item.itemKey, {
      originalName: '补充材料.png', mediaType: 'image/png', data: Buffer.from([1]),
    }, NOW)
    expect(again.fileName).toBe('补充材料.png')
    db.update(checklistExecution).set({ status: 'filling' }).where(eq(checklistExecution.id, ex12)).run()
  })

  it('已撤回与已调减的实例拒传（取舍：与保存/队列同口径——工单 Comments）', () => {
    // 调减退出实施队列：ex11 未填写（约束允许直改 scope_status）→ 负责人上传被拒
    db.update(checklistExecution).set({ scopeStatus: 'reduced' }).where(eq(checklistExecution.id, ex11)).run()
    const item11 = itemRow(ex11)
    expect(() => uploadEvidence(db, SHI, ex11, item11.itemKey, {
      originalName: '调减后.png', mediaType: 'image/png', data: Buffer.from([1]),
    }, NOW)).toThrow(/退出实施队列/)
    // 撤回：同样拒传
    db.update(checklistExecution).set({ scopeStatus: 'active', status: 'withdrawn' }).where(eq(checklistExecution.id, ex11)).run()
    expect(() => uploadEvidence(db, SHI, ex11, item11.itemKey, {
      originalName: '撤回后.png', mediaType: 'image/png', data: Buffer.from([1]),
    }, NOW)).toThrow(/已撤回/)
    db.update(checklistExecution).set({ status: 'not_started' }).where(eq(checklistExecution.id, ex11)).run()
  })

  it('受控打开（D16）：任务成员可打开；非本任务成员（持 evidence.download 也一样）403 并带评估行标识；持 plan.write 者可打开', () => {
    const item = itemRow(ex12)
    const [view] = listEvidence(db, ex12, item.itemKey)
    // 任务成员（负责人史国向）可打开
    const opened = openEvidence(db, SHI, view!.fileId)
    expect(opened).toMatchObject({ fileName: view!.fileName, assessmentId: item.id, itemKey: item.itemKey, executionId: ex12 })
    expect(existsSync(opened.absolutePath)).toBe(true)
    // 非本任务成员（何佳）：数据范围 403（权限码在接口层 requirePermission 判，服务层只管范围）
    try {
      openEvidence(db, HEJIA, view!.fileId)
      throw new Error('应当被拒')
    } catch (e) {
      expect(e).toBeInstanceOf(EvidenceDenied)
      expect((e as EvidenceDenied).assessmentId).toBe(item.id)
      expect((e as Error).message).toContain('任务的成员')
    }
    // 持 plan.write（演示管理员，不是成员）可打开
    const adminOpened = openEvidence(db, ACTOR, view!.fileId)
    expect(adminOpened.assessmentId).toBe(item.id)
  })

  it('资源层受控：存档路径越界与文件缺失 404；没有证据关联的文件 404；对象不存在 404', () => {
    const item = itemRow(ex12)
    const [view] = listEvidence(db, ex12, item.itemKey)
    // 越界：直插一条存档路径在根目录之外的 stored_file 并挂上关联
    const [outside] = db.insert(storedFile).values({
      storagePath: '../outside.png', originalName: '越界.png', mediaType: 'image/png',
      byteSize: 1, fileHash: 'deadbeef', uploadedBy: ZHANG.id, uploadedAt: NOW, status: 'available',
    }).returning({ id: storedFile.id }).all()
    db.insert(fileLink).values({
      fileId: outside!.id, objectType: 'assessment', objectId: item.id,
      contentRevision: item.updatedRevision, usage: 'evidence', createdBy: ZHANG.id, createdAt: NOW,
    }).run()
    expect(() => openEvidence(db, SHI, outside!.id)).toThrow(/存档路径越界/)
    // 缺失：库里有行、盘上没有文件
    const [missing] = db.insert(storedFile).values({
      storagePath: `assessments/${ex12}/${TODAY}/ghost.png`, originalName: '缺失.png', mediaType: 'image/png',
      byteSize: 1, fileHash: 'feedface', uploadedBy: ZHANG.id, uploadedAt: NOW, status: 'available',
    }).returning({ id: storedFile.id }).all()
    db.insert(fileLink).values({
      fileId: missing!.id, objectType: 'assessment', objectId: item.id,
      contentRevision: item.updatedRevision, usage: 'evidence', createdBy: ZHANG.id, createdAt: NOW,
    }).run()
    expect(() => openEvidence(db, SHI, missing!.id)).toThrow(/证据文件缺失/)
    // 没有证据关联的文件（如其他用途的引用）404
    const [unlinked] = db.insert(storedFile).values({
      storagePath: `assessments/${ex12}/${TODAY}/orphan.png`, originalName: '无关联.png', mediaType: 'image/png',
      byteSize: 1, fileHash: '0badbad0', uploadedBy: ZHANG.id, uploadedAt: NOW, status: 'available',
    }).returning({ id: storedFile.id }).all()
    expect(() => openEvidence(db, SHI, unlinked!.id)).toThrow(/没有证据关联/)
    // 对象不存在
    expect(() => openEvidence(db, SHI, 999999)).toThrow(EvidenceNotFound)
    // 清理：移除两条直插的关联与文件行（保持库里只剩真实链路的行）
    db.delete(fileLink).where(eq(fileLink.fileId, outside!.id)).run()
    db.delete(storedFile).where(eq(storedFile.id, outside!.id)).run()
    db.delete(fileLink).where(eq(fileLink.fileId, missing!.id)).run()
    db.delete(storedFile).where(eq(storedFile.id, missing!.id)).run()
    db.delete(storedFile).where(eq(storedFile.id, unlinked!.id)).run()
  })
})
