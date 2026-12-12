import type { Diagnostic } from '@codemirror/lint'

export interface CompilationIssue {
  readonly sourceRange: readonly [start: number, end: number, module: number]
  readonly message: string
  readonly severity: 'Warning' | 'Error' | 'Fatal'
}

export function editorDiagnostics(text: string, issues: readonly CompilationIssue[]): Diagnostic[] {
  const local = issues.filter(({ sourceRange }) => sourceRange[2] === 0)
  const offsets = [...new Set(local.flatMap(({ sourceRange: [from, to] }) => [from, to]))].sort((a, b) => a - b)
  const positions = new Map<number, number>()
  let cursor = 0
  let byte = 0
  let codeUnit = 0
  for (const char of text) {
    while (cursor < offsets.length && offsets[cursor] <= byte) positions.set(offsets[cursor++], codeUnit)
    if (cursor === offsets.length) break
    codeUnit += char.length
    const point = char.codePointAt(0)!
    byte += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
  }
  return local.map(({ message, severity, sourceRange: [start, end] }) => {
    const from = positions.get(start) ?? text.length
    const to = positions.get(end) ?? text.length
    return { from, to: Math.max(to, from), message, severity: severity === 'Warning' ? 'warning' : 'error' }
  })
}
