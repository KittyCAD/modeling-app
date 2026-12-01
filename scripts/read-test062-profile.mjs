import { readFileSync } from 'node:fs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
for (const file of process.argv.slice(2)) {
  const { run, reason, points } = read(file)
  console.log(`\n${run} (${reason})`)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    console.log(
      `${(b.elapsedMs - a.elapsedMs).toFixed(1)} ms  ${a.phase} -> ${b.phase}`
    )
  }
  if (!['stopped', 'timeout'].includes(reason)) continue
  const { nodes, samples } = read(file.replace(/\.json$/, '.cpuprofile'))
  const frames = new Map(nodes.map((node) => [node.id, node]))
  const parent = new Map(
    nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id]))
  )
  const counts = new Map()
  for (const id of samples) counts.set(id, (counts.get(id) ?? 0) + 1)
  console.log(`Top sampled stacks (${samples.length} samples; leaf first):`)
  for (const [leaf, n] of [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)) {
    const stack = []
    for (let id = leaf; id !== undefined; id = parent.get(id)) {
      const { functionName, scriptId, lineNumber } = frames.get(id).callFrame
      stack.push(functionName || `anonymous@${scriptId}:${lineNumber + 1}`)
    }
    console.log(`${n}  ${stack.join(' <- ')}`)
  }
}
