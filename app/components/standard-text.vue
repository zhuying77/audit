<script setup lang="ts">
// 标准原文的展示：解析器把格内嵌表与章节级表写成「| 格 | 格 |」行（server/utils/ism-parser.ts 的 renderEmbeddedTable），
// 这里把连续的这类行还原成表格，其余行按段落显示。只做展示，不改原文。
const props = defineProps<{ text: string | null | undefined }>()

type Block = { kind: 'p'; text: string } | { kind: 'table'; rows: string[][] }

const blocks = computed<Block[]>(() => {
  const out: Block[] = []
  for (const line of (props.text ?? '').split('\n')) {
    const t = line.trim()
    if (!t) continue
    if (t.startsWith('|') && t.endsWith('|') && t.length > 1) {
      const cells = t.slice(1, -1).split(' | ').map((c) => c.trim())
      const last = out.at(-1)
      if (last?.kind === 'table') last.rows.push(cells)
      else out.push({ kind: 'table', rows: [cells] })
    } else {
      out.push({ kind: 'p', text: t })
    }
  }
  return out
})
</script>

<template>
  <div class="standard-text">
    <template v-for="(b, i) in blocks" :key="i">
      <p v-if="b.kind === 'p'" class="en">{{ b.text }}</p>
      <table v-else class="embedded">
        <tbody>
          <tr v-for="(r, j) in b.rows" :key="j" :class="{ head: j === 0 }">
            <td v-for="(c, k) in r" :key="k">{{ c }}</td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
.standard-text .en { margin: 0 0 6px; font-size: 13px; line-height: 1.6; }
.embedded { width: 100%; margin: 4px 0 10px; border-collapse: collapse; font-size: 12px; line-height: 1.5; }
.embedded td { padding: 5px 8px; border: 1px solid #dce5ec; vertical-align: top; }
.embedded tr.head td { background: var(--audit-head, #dce8ef); color: #244a62; }
</style>
