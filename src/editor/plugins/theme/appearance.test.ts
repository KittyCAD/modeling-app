import { history, undo } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { highlightingFor } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { kcl } from '@kittycad/codemirror-lang-kcl'
import { tags } from '@lezer/highlight'
import {
  editorKclHighlight,
  editorMarkdownHighlight,
  editorVisualTheme,
} from '@src/editor/plugins/theme'
import { editorAppearance } from '@src/editor/plugins/theme/appearance'
import { expect, it, vi } from 'vitest'

it.each(['light', 'dark'] as const)(
  'recolors KCL literals independently in a live %s buffer',
  (mode) => {
    const parent = document.body.appendChild(document.createElement('div'))
    const view = new EditorView({
      parent,
      doc: 'import "part.glb"\nwidth = 42',
      extensions: [kcl(), editorVisualTheme[mode], editorKclHighlight],
    })
    try {
      parent.style.setProperty('--theme-string', 'green')
      parent.style.setProperty('--theme-number', 'red')
      const tokens = Array.from(view.contentDOM.querySelectorAll('span'))
      const color = (text: string) => {
        const span = tokens.find((token) => token.textContent === text)
        return span && getComputedStyle(span).color
      }
      expect(color('"part.glb"')).toBe('green')
      expect(color('42')).toBe('red')
      parent.style.setProperty('--theme-number', 'blue')
      expect(color('42')).toBe('blue')
      expect(color('"part.glb"')).toBe('green')
    } finally {
      view.destroy()
      parent.remove()
    }
  }
)

it('switches a live buffer between app themes without losing its syntax styling or undo history', async () => {
  const view = new EditorView({
    doc: '# Heading',
    extensions: [
      history(),
      markdown(),
      editorAppearance(),
      editorMarkdownHighlight.light,
      editorMarkdownHighlight.dark,
    ],
  })
  try {
    const light = highlightingFor(view.state, [tags.heading1])
    view.dispatch({ changes: { from: 0, insert: 'edited ' } })
    document.body.classList.add('dark')
    await vi.waitFor(() =>
      expect(view.state.facet(EditorView.darkTheme)).toBe(true)
    )
    const dark = highlightingFor(view.state, [tags.heading1])
    expect(dark).toBeTruthy()
    expect(dark).not.toBe(light)
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('# Heading')
    document.body.classList.remove('dark')
    await vi.waitFor(() =>
      expect(view.state.facet(EditorView.darkTheme)).toBe(false)
    )
    expect(highlightingFor(view.state, [tags.heading1])).toBe(light)
  } finally {
    view.destroy()
    document.body.classList.remove('dark')
  }
})
