// 站内通知行的催办/预警插入共用件（M3（里程碑 3，整改闭环）里程碑末专项清理）：「插一行通知（eventKey
// （事件键）幂等：onConflictDoNothing＋returning 判本次是否新建）」原先在整改预警同步（alert-derivation
// 的 syncNotifications）、整改催办（同文件 writeRemind）与任务催办（tracking-service 的 remindTask）三处
// 同构——分类与紧急度统一按档位映射（临期→「临期」/normal（普通）、逾期→「逾期」/high（高）），收在这一份；
// 标题、内容与事件键由调用方按各自口径拼好传入（三处的文案语义不同，不收拢）。
// 收件人计数段（本次新建数与同日跳过数）也收在这一份——两处催办结果的同一口径。
import { notification } from '../db/schema'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

/** 一次通知行插入的差异点（收件人、事件键、档位、文案与业务对象定位） */
export interface ReminderNotificationSpec {
  recipientId: number
  /** 事件键（收件人＋事件键的唯一索引 uq_notification_event 兜底幂等——同键同人不重复建行） */
  eventKey: string
  /** 档位：临期（due_soon）或逾期（overdue）——决定通知行的分类与紧急度 */
  kind: 'due_soon' | 'overdue'
  title: string
  content: string
  objectType: string
  objectId: number
}

/** 插一行催办/预警通知（幂等）：同收件人同事件键已有行时被唯一索引兜底跳过，返回本次是否新建
 *  （调用方的 notified 标记与计数都用它） */
export function insertReminderNotification(db: Dbx, spec: ReminderNotificationSpec, now: string): boolean {
  const inserted = db.insert(notification).values({
    recipientId: spec.recipientId,
    eventKey: spec.eventKey,
    category: spec.kind === 'due_soon' ? '临期' : '逾期',
    urgency: spec.kind === 'due_soon' ? 'normal' : 'high',
    title: spec.title,
    content: spec.content,
    objectType: spec.objectType,
    objectId: spec.objectId,
    createdAt: now,
    readAt: null,
  }).onConflictDoNothing().returning({ id: notification.id }).all()
  return inserted.length > 0
}

/** 催办收件人的计数口径：本次新建通知行数（notified 为真者）与同日已催办过、本次跳过的收件人数 */
export function reminderCounts(recipients: readonly { notified: boolean }[]): { notifiedCount: number; skippedCount: number } {
  const notifiedCount = recipients.filter((r) => r.notified).length
  return { notifiedCount, skippedCount: recipients.length - notifiedCount }
}
