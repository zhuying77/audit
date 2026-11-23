// 测试隔离辅助（2026-11-23 评审 R04 建议：三个测试文件的近同实现收拢到此处）。
// 用法：const { removeTestPath, snapshot, fileStamp } = createTestIsolation('data/test-xxx')
// - removeTestPath：专属路径清理，带白名单（前缀不符直接抛错），防止误删真实存档或开发库
// - snapshot：目录内各文件的内容散列快照；递归含子目录（正式存档按「对象+日期」分目录，
//   跳过目录会漏掉全部存档，等于没在保护真实数据）；目录不存在返回 null
// - fileStamp：文件的大小与修改时间指纹；不存在返回 null
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'

export function createTestIsolation(prefix: string) {
  if (!prefix.startsWith('data/test-')) throw new Error(`隔离前缀必须以 data/test- 开头：${prefix}`)
  const removeTestPath = (p: string) => {
    if (!p.startsWith(prefix)) throw new Error(`拒绝清理非测试专属路径：${p}`)
    rmSync(p, { recursive: true, force: true })
  }
  const snapshot = (dir: string): Record<string, string> | null => {
    if (!existsSync(dir)) return null
    const out: Record<string, string> = {}
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true }).sort((a, z) => a.name.localeCompare(z.name))) {
        const full = `${d}/${e.name}`
        if (e.isDirectory()) walk(full)
        else out[full.slice(dir.length + 1)] = createHash('sha256').update(readFileSync(full)).digest('hex')
      }
    }
    walk(dir)
    return out
  }
  const fileStamp = (p: string): string | null => {
    if (!existsSync(p)) return null
    const s = statSync(p)
    return `${s.size}:${s.mtimeMs}`
  }
  return { removeTestPath, snapshot, fileStamp }
}
