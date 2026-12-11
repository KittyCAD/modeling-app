import type { LRLanguage } from '@codemirror/language'

// Only top-level @settings can select the grammar, even when it follows code.
// Skip quoted strings and comments when looking for the annotation's delimiters.
const delimiters =
  /^#![^\n]*|\/\/[^\n]*|\/\*.*?(?:\*\/|$)|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|@settings\(|[()[\]{}]/gs

function* settingsAnnotations(code: string) {
  const lastSettings = code.lastIndexOf('@settings(')
  if (lastSettings < 0) return

  let depth = 0
  let start = -1
  for (const { 0: token, index } of code.matchAll(delimiters)) {
    if (start < 0 && index > lastSettings) break
    if (token === '@settings(') {
      if (depth === 0) start = index
      depth++
    } else if (token === '(' || token === '[' || token === '{') {
      depth++
    } else if (token === ')' || token === ']' || token === '}') {
      depth = Math.max(0, depth - 1)
      if (start < 0 || depth > 0) continue

      if (token === ')') yield code.slice(start, index + 1)
      start = -1
    }
  }
}

export function usesBlocksKcl4Dialect(
  code: string,
  parser: LRLanguage['parser']
) {
  let blocksKcl4 = false
  for (const annotation of settingsAnnotations(code)) {
    const list = parser
      .parse(annotation)
      .topNode.getChild('Annotation')
      ?.getChild('AnnotationList')
    for (const property of list?.getChildren('AnnotationProperty') ?? []) {
      const key = property.getChild('PropertyName')
      if (
        !key ||
        annotation.slice(key.from, key.to) !== 'kclVersion' ||
        !property.getChild('Equals')
      ) {
        continue
      }

      let value = property.getChild('Expression')
      while (value?.name === 'ParenthesizedExpression')
        value = value.getChild('Expression')
      if (value?.name !== 'String' && value?.name !== 'Number') continue
      const raw = annotation.slice(value.from, value.to)
      const version = value.name === 'String' ? raw.slice(1, -1) : raw
      const match = /^(\d+)(?:\.\d+){0,2}(?:-preview)?$/.exec(version)
      if (match) blocksKcl4 = Number(match[1]) >= 4
    }
  }
  return blocksKcl4
}
