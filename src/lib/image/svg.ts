import { computed, effect, signal } from '@preact/signals-core'
import { SaxesParser } from 'saxes'
import type { Editor, CodeEditorHost } from '@src/lib/editors/registry/contract'
import type { FileDiagnostic } from '@src/lib/editorProblems/registry/contract'
import { publishDiagnostics } from '@src/lib/editors/diagnostics'

function error(from: number, to: number, message: string): FileDiagnostic {
  return { from, to, message, severity: 'error', source: 'SVG' }
}

// Parse without creating DOM nodes. Parser positions and CodeMirror offsets
// both count UTF-16 code units. Prefer the offending tag over a single bracket.
function parseSvg(text: string) {
  const parser = new SaxesParser({ xmlns: true })
  let root: { from: number; to: number } | undefined
  let issue: FileDiagnostic | undefined
  parser.on('opentagstart', ({ name }) => {
    if (!root) {
      const from = text.lastIndexOf('<', parser.position - 1) + 1
      root = { from, to: from + name.length }
    }
  })
  parser.on('opentag', ({ local, uri }) => {
    parser.off('opentag')
    if (!root) return
    if (local !== 'svg') {
      issue = error(root.from, root.to, 'Expected an <svg> root element.')
    } else if (uri !== 'http://www.w3.org/2000/svg') {
      issue = error(
        root.from,
        root.to,
        'Declare the SVG namespace on the root element (xmlns="http://www.w3.org/2000/svg").'
      )
    }
  })
  try {
    parser.write(text).close()
  } catch (cause) {
    const to = Math.min(parser.position, text.length)
    const start = text.lastIndexOf('<', to - 1)
    const from =
      start >= 0 && text[to - 1] === '>' ? start : Math.max(0, to - 1)
    const reason =
      cause instanceof Error
        ? cause.message.replace(/^\d+:\d+: /, '')
        : 'Invalid XML.'
    issue = error(from, to, reason)
  }
  return { root, issue }
}

/** Share one analysis across Image, Code and the status bar. Each decode callback
 * writes only to the revision it displayed, even after another edit. */
function observeSvg(editor: Editor) {
  return computed(() => {
    const text = editor.contents.value
    const { root, issue } = parseSvg(text)
    const failed = signal(false)
    const diagnostics = computed(() => {
      if (issue) return [issue]
      if (root && failed.value)
        return [
          error(
            root.from,
            root.to,
            'The browser could not decode the SVG image.'
          ),
        ]
      return []
    })
    return { text, failed, diagnostics }
  })
}

const documents = new WeakMap<Editor, ReturnType<typeof observeSvg>>()
export function svgDocument(editor: Editor) {
  if (
    editor.binary ||
    editor.classification.value?.mediaType !== 'image/svg+xml'
  )
    return
  let document = documents.get(editor)
  if (!document) {
    document = observeSvg(editor)
    documents.set(editor, document)
  }
  return document.value
}

export function svgDiagnostics(editor: Editor) {
  return svgDocument(editor)?.diagnostics.value ?? []
}

export function svgCode({ editor, view, onDispose }: CodeEditorHost) {
  onDispose(
    effect(() => {
      const items = svgDiagnostics(editor)
      const doc = editor.state.doc
      let active = true
      queueMicrotask(() => {
        if (active && view.state.doc.eq(doc))
          publishDiagnostics(view, 'execution', items)
      })
      return () => {
        active = false
      }
    })
  )
  onDispose(() => publishDiagnostics(view, 'execution', []))
  return []
}
