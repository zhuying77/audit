// 风险等级评估总览（原型 m5（整改闭环）「风险等级评估」页签；需求 10.3 节 RISK-01—RISK-04）：只读推导，不写库。
// - 矩阵：当前生效的 risk_matrix 配置（RISK-01 的 5×5、四档区间与颜色），按严重度×可能性逐格算出等级；
// - 版本：risk_matrix 的全部配置版本（RISK-03——新配置只用于后续评估，既有问题保留入账时的风险快照）；
// - 人工调整记录：调整过等级的问题（RISK-02 的维度取值、计算值、自动等级、调整等级、理由、人员与时间）；
// - 分布：在账问题（已撤销不计）按当前等级（人工调整级优先）计数。
// 矩阵的编辑与发布新版本不在本页（配置版本走系统设置的配置管理），本页只展示。
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { appUser, issue } from '../db/schema'
import { loadRiskMatrix, riskTripleOf } from './submission-service'
import { listSettingVersions } from './setting-service'

type Dbx = BetterSQLite3Database<typeof import('../db/schema')>

export interface RiskLevelBand {
  level: number
  name: string
  color: string
  min: number
  max: number
}

export interface RiskMatrixCell {
  severity: number
  likelihood: number
  value: number
  level: number | null
}

export interface RiskAdjustmentRow {
  issueId: number
  number: string
  severity: number | null
  likelihood: number | null
  riskValue: number | null
  automaticRiskLevel: number | null
  adjustedRiskLevel: number
  reason: string | null
  adjustedByName: string | null
  adjustedAt: string | null
}

export interface RiskOverview {
  /** 当前生效矩阵（没有生效配置时为 null——页面给可读提示，不伪造） */
  matrix: {
    revisionNo: number | null
    effectiveAt: string | null
    levels: RiskLevelBand[]
    /** 行＝严重度从高到低，列＝可能性从低到高（与原型的矩阵摆放一致） */
    rows: RiskMatrixCell[][]
    internalAndTemporaryCategory: { minLevel: number; maxLevel: number; category: string }[]
  } | null
  versions: { revisionNo: number; status: string; effectiveAt: string | null; createdBy: string | null; createdAt: string }[]
  adjustments: RiskAdjustmentRow[]
  /** 在账问题按当前等级计数（键：等级；null 计入「未定级」） */
  distribution: { level: number | null; count: number }[]
}

export function riskOverview(db: Dbx): RiskOverview {
  const config = loadRiskMatrix(db)
  const versions = listSettingVersions(db).filter((v) => v.code === 'risk_matrix')
  const active = versions.find((v) => v.status === 'active') ?? null

  let matrix: RiskOverview['matrix'] = null
  if (config?.levels?.length) {
    const sevMax = config.axes?.severity?.max ?? 5
    const sevMin = config.axes?.severity?.min ?? 1
    const likMax = config.axes?.likelihood?.max ?? 5
    const likMin = config.axes?.likelihood?.min ?? 1
    const rows: RiskMatrixCell[][] = []
    for (let s = sevMax; s >= sevMin; s--) {
      const row: RiskMatrixCell[] = []
      for (let l = likMin; l <= likMax; l++) {
        const triple = riskTripleOf(s, l, config)
        row.push({ severity: s, likelihood: l, value: s * l, level: triple.automaticRiskLevel })
      }
      rows.push(row)
    }
    matrix = {
      revisionNo: active?.revisionNo ?? null,
      effectiveAt: active?.effectiveAt ?? null,
      levels: [...config.levels].sort((a, b) => a.level - b.level),
      rows,
      internalAndTemporaryCategory: config.internalAndTemporaryCategory ?? [],
    }
  }

  const adjustedRows = db.select().from(issue)
    .where(and(isNotNull(issue.adjustedRiskLevel), inArray(issue.ledgerStatus, ['registered', 'withdrawn'])))
    .orderBy(asc(issue.riskAdjustedAt), asc(issue.id)).all()
  const userIds = [...new Set(adjustedRows.map((r) => r.riskAdjustedBy).filter((v): v is number => v !== null))]
  const users = new Map(userIds.length
    ? db.select({ id: appUser.id, name: appUser.displayName }).from(appUser).where(inArray(appUser.id, userIds)).all().map((u) => [u.id, u.name])
    : [])
  const adjustments = adjustedRows.map((r) => ({
    issueId: r.id,
    number: r.number,
    severity: r.severity,
    likelihood: r.likelihood,
    riskValue: r.riskValue,
    automaticRiskLevel: r.automaticRiskLevel,
    adjustedRiskLevel: r.adjustedRiskLevel as number,
    reason: r.riskAdjustmentReason,
    adjustedByName: r.riskAdjustedBy !== null ? users.get(r.riskAdjustedBy) ?? null : null,
    adjustedAt: r.riskAdjustedAt,
  }))

  const counts = new Map<number | null, number>()
  for (const r of db.select({ auto: issue.automaticRiskLevel, adjusted: issue.adjustedRiskLevel }).from(issue)
    .where(eq(issue.ledgerStatus, 'registered')).all()) {
    const level = r.adjusted ?? r.auto
    counts.set(level, (counts.get(level) ?? 0) + 1)
  }
  const distribution = [...counts.entries()]
    .sort((a, b) => (a[0] ?? 99) - (b[0] ?? 99))
    .map(([level, count]) => ({ level, count }))

  return {
    matrix,
    versions: versions.map((v) => ({ revisionNo: v.revisionNo, status: v.status, effectiveAt: v.effectiveAt, createdBy: v.createdBy, createdAt: v.createdAt })),
    adjustments,
    distribution,
  }
}
