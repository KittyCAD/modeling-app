import type {
  Revision,
  RevisionFile,
  RevisionPage,
  Snapshot,
} from '@src/lib/versionControl/registry/contract'
import { diffLines, diffWordsWithSpace } from 'diff'

export function addPage(
  previous: RevisionPage,
  result: RevisionPage,
  cursor?: string
): RevisionPage {
  const items = new Map((cursor ? previous.items : []).map((v) => [v.id, v]))
  for (const item of result.items) {
    items.set(item.id, item)
  }
  return {
    items: [...items.values()],
    nextCursor: result.nextCursor !== cursor ? result.nextCursor : undefined,
  }
}

/** The service returns newest first. A lane follows the recorded parent until
 * that row is reached. Never infer links from time or from adjacency. */
export function lanes(rows: readonly Revision[]) {
  const positions = new Map(rows.map((r, i) => [r.id, i]))
  const active = new Map<number, string>()
  const main = new Set<string>()
  let node = rows.find((r) => r.current)
  while (node && !main.has(node.id)) {
    main.add(node.id)
    const i: number | undefined =
      node.ancestry === 'recorded' && node.parent
        ? positions.get(node.parent)
        : undefined
    node = i === undefined ? undefined : rows[i]
  }
  let width = 1
  const track = rows.map((r, i) => {
    const pass: number[] = [],
      incoming: number[] = []
    for (const [lane, target] of active) {
      if (target === r.id) {
        incoming.push(lane)
        active.delete(lane)
      } else {
        pass.push(lane)
      }
    }
    let lane = main.has(r.id) ? 0 : (incoming[0] ?? (main.size ? 1 : 0))
    while (active.has(lane)) {
      lane++
    }
    width = Math.max(width, lane + 1)
    const position =
      r.ancestry === 'recorded' && r.parent
        ? positions.get(r.parent)
        : undefined
    const linked = position !== undefined && position > i
    if (linked && r.parent) {
      active.set(lane, r.parent)
    }
    return {
      lane,
      incoming,
      pass,
      linked,
      missing: r.ancestry === 'recorded' && !linked,
    }
  })
  return { track, width, main }
}

export type FileChange =
  | 'Added'
  | 'Removed'
  | 'Modified'
  | 'Unchanged'
  | 'Unverified'
  | 'File'
export type FilePair = {
  path: string
  a?: RevisionFile
  b?: RevisionFile
  change: FileChange
}
export function compareFiles(b: Snapshot, a?: Snapshot): FilePair[] {
  const older = new Map(a?.files.map((file) => [file.path, file]))
  const newer = new Map(b.files.map((file) => [file.path, file]))
  const paths = new Set([...older.keys(), ...newer.keys()])
  function status(x?: RevisionFile, y?: RevisionFile): FileChange {
    if (!a) {
      return 'File'
    }
    if (!x) {
      return 'Added'
    }
    if (!y) {
      return 'Removed'
    }
    if (x.bytes !== y.bytes) {
      return 'Modified'
    }
    if (x.hash && y.hash) {
      return x.hash.toLowerCase() === y.hash.toLowerCase()
        ? 'Unchanged'
        : 'Modified'
    }
    return 'Unverified'
  }
  return [...paths]
    .map((path) => {
      const x = older.get(path),
        y = newer.get(path)
      return { path, a: x, b: y, change: status(x, y) }
    })
    .sort(
      (x, y) =>
        Number(x.change === 'Unchanged') - Number(y.change === 'Unchanged') ||
        Number(y.path === b.entrypoint) - Number(x.path === b.entrypoint) ||
        x.path.localeCompare(y.path)
    )
}

export function sizes(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1048576) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / 1048576).toFixed(1)} MB`
}
export function bytes(snapshot: Snapshot) {
  return snapshot.files.reduce((sum, item) => sum + item.bytes, 0)
}
export const textLimit = 256 * 1024
export function canRead(pair: FilePair) {
  if (
    !/\.(kcl|toml|md|txt|csv|json|ini|xml|svg|ya?ml|tsv|log|dxf)$/i.test(
      pair.path
    )
  ) {
    return 'Binary or unsupported file. Download the version to inspect it.'
  }
  if (Math.max(pair.a?.bytes ?? 0, pair.b?.bytes ?? 0) > textLimit) {
    return 'File exceeds the 256 KB text preview limit.'
  }
}
function decode(data?: Uint8Array) {
  if (!data) {
    return ''
  }
  if (data.byteLength > textLimit || data.includes(0)) {
    return
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      data
    )
  } catch {
    return
  }
}
export type Line = {
  kind: 'same' | 'add' | 'remove'
  before?: number
  after?: number
  text: string
  last: boolean
  tokens?: { text: string; changed: boolean; offset: number }[]
}
export type Changes = { lines: readonly Line[]; added: number; removed: number }

// In equal-length substitutions, call out the edited dimensions within
// the deleted and added lines. Preserve even whitespace verbatim. Avoid
// guessing how to pair inserted paragraphs, and bound work on generated KCL.
function emphasizeChanges(lines: Line[]) {
  let remaining = 32 * 1024
  let i = 0
  while (i < lines.length && remaining > 0) {
    if (lines[i].kind !== 'remove') {
      i++
      continue
    }
    const start = i
    while (lines[i]?.kind === 'remove') {
      i++
    }
    const next = i
    while (lines[i]?.kind === 'add') {
      i++
    }
    if (next - start !== i - next) {
      continue
    }
    for (let k = 0; k < i - next; k++) {
      const from = lines[start + k]
      const to = lines[next + k]
      const size = from.text.length + to.text.length
      if (size > 2048 || size > remaining || from.text === to.text) {
        continue
      }
      remaining -= size
      const tokens = diffWordsWithSpace(from.text, to.text, {
        maxEditLength: 32,
        timeout: 6,
      })
      if (
        !tokens?.some(
          (part) => !part.added && !part.removed && part.value.trim()
        )
      ) {
        continue
      }
      let left = 0
      let right = 0
      from.tokens = []
      to.tokens = []
      for (const part of tokens) {
        const text = part.value
        if (!part.added) {
          from.tokens.push({ text, changed: !!part.removed, offset: left })
          left += text.length
        }
        if (!part.removed) {
          to.tokens.push({ text, changed: !!part.added, offset: right })
          right += text.length
        }
      }
    }
  }
}

function tooManyLines(text: string) {
  const limit = 4000
  return (
    text.split('\n', limit + 2).length > limit + (text.endsWith('\n') ? 1 : 0)
  )
}

export function compareText(
  left: Uint8Array | undefined,
  right: Uint8Array | undefined,
  compare = true
): Changes | Error {
  const b = decode(right)
  const a = compare ? decode(left) : b
  if (a === undefined || b === undefined) {
    return new Error('This file cannot be shown as UTF-8 text.')
  }
  if (tooManyLines(a) || tooManyLines(b)) {
    return new Error(
      'More than 4,000 lines. Download the version to inspect this file.'
    )
  }
  const changes = diffLines(a, b, { timeout: 150, maxEditLength: 1200 })
  if (!changes) {
    return new Error(
      'Too many changes for an inline comparison. Download the versions to compare them locally.'
    )
  }
  const lines: Line[] = []
  let before = 1,
    after = 1,
    added = 0,
    removed = 0
  for (const change of changes) {
    const chunks = change.value.split('\n')
    const missingEnd = chunks.at(-1) !== ''
    if (!missingEnd) {
      chunks.pop()
    }
    for (const [i, text] of chunks.entries()) {
      const kind = change.added ? 'add' : change.removed ? 'remove' : 'same'
      if (change.added) {
        added++
      }
      if (change.removed) {
        removed++
      }
      lines.push({
        kind,
        before: change.added ? undefined : before++,
        after: change.removed ? undefined : after++,
        text: text.replace(/\r$/, '↵'),
        last: missingEnd && i === chunks.length - 1,
      })
    }
  }
  emphasizeChanges(lines)
  return { lines, added, removed }
}
