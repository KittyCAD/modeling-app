import { isDeepStrictEqual } from 'node:util'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import { isWorldPath, type WorldFiles } from '@src/lib/playground/worldRepo'
import { isArray, isRecord } from '@src/lib/utils'

const reserved = new Set(['__proto__', 'prototype', 'constructor'])
type Replacement = { from: number; to: number; text: string }

// Use the compiler's syntax tree for offsets only. JSON.parse remains the
// authority for the file and old values. Splice just the target so a small
// change preserves the whitespace and numeric spelling of unrelated data.
function documentFor(source: string) {
  JSON.parse(source)
  const text = `(${source})`
  const root = javascriptLanguage.parser
    .parse(text)
    .topNode.getChild('ExpressionStatement')
    ?.getChild('ParenthesizedExpression')?.firstChild?.nextSibling
  const replacements: Replacement[] = []
  return {
    replace(path: readonly unknown[], before: unknown, after: unknown) {
      let node = root
      for (const key of path) {
        if (
          node?.name === 'ArrayExpression' &&
          typeof key === 'number' &&
          Number.isSafeInteger(key) &&
          key >= 0
        ) {
          node = node.firstChild?.nextSibling
          for (let i = 0; i < key && node; i++) {
            node = node.nextSibling?.nextSibling
          }
        } else if (
          node?.name === 'ObjectExpression' &&
          typeof key === 'string' &&
          !reserved.has(key)
        ) {
          const matches = node.getChildren('Property').filter((property) => {
            const field = property.firstChild
            return field && JSON.parse(text.slice(field.from, field.to)) === key
          })
          if (matches.length !== 1) {
            return false
          }
          node = matches[0].lastChild
        } else {
          return false
        }
      }
      if (
        !node ||
        !isDeepStrictEqual(JSON.parse(text.slice(node.from, node.to)), before)
      ) {
        return false
      }
      const { from, to } = node
      if (replacements.some((r) => from < r.to && to > r.from)) {
        return false
      }
      replacements.push({ from, to, text: JSON.stringify(after) })
      return true
    },
    finish() {
      let next = text
      for (const r of replacements.sort((a, b) => b.from - a.from)) {
        next = next.slice(0, r.from) + r.text + next.slice(r.to)
      }
      return next.slice(1, -1)
    },
  }
}

// The command is untrusted model output. It never addresses the filesystem,
// creates files or writes into the caller's snapshot, even on the last edit.
export function editWorldData(
  files: WorldFiles,
  imported: { has(file: string): boolean },
  command: string
): WorldFiles | undefined {
  if (Buffer.byteLength(command) > 64 * 1024) {
    return
  }
  try {
    let invalid = false
    const edits: unknown = JSON.parse(command, (key, value: unknown) => {
      if (
        reserved.has(key) ||
        (typeof value === 'number' && !Number.isFinite(value))
      ) {
        invalid = true
      }
      return value
    })
    if (invalid || !isArray(edits) || edits.length < 1 || edits.length > 64) {
      return
    }
    const documents = new Map<string, ReturnType<typeof documentFor>>()
    for (const edit of edits) {
      if (
        !isRecord(edit) ||
        !Object.hasOwn(edit, 'before') ||
        !Object.hasOwn(edit, 'after') ||
        Object.keys(edit).length !== 4
      ) {
        return
      }
      const { file, path, before, after } = edit
      if (
        typeof file !== 'string' ||
        !isWorldPath(file) ||
        !file.endsWith('.json') ||
        !Object.hasOwn(files, file) ||
        !imported.has(file) ||
        !isArray(path) ||
        path.length > 64 ||
        isDeepStrictEqual(before, after)
      ) {
        return
      }
      const doc = documents.get(file) ?? documentFor(files[file])
      if (!doc.replace(path, before, after)) {
        return
      }
      documents.set(file, doc)
    }
    const next = { ...files }
    for (const [file, doc] of documents) {
      next[file] = doc.finish()
    }
    if (
      Object.values(next).reduce((n, t) => n + Buffer.byteLength(t), 0) >
      5 * 1024 * 1024
    ) {
      return
    }
    return next
  } catch {
    return
  }
}
