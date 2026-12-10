import '@src/lib/projectSession/next/testFeature'
import { rustLanguage } from '@codemirror/lang-rust'
import {
  ensureSyntaxTree,
  highlightingFor,
  language,
} from '@codemirror/language'
import { Prec, StateEffect } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { highlightTree } from '@lezer/highlight'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { codeSurface, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import rustExtension from '@src/lib/rust/registry'
import { Registry } from 'plankton'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

describe('Rust highlighting', () => {
  let registry: Registry
  beforeAll(async () => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  })
  beforeEach(async () => {
    registry = new Registry()
    await registry.configure([editorsExtension, rustExtension])
  })
  afterEach(async () => {
    await registry.dispose()
  })

  it.each(['main.rs', 'count-lines.zds.rs'])(
    'highlights Rust tokens in the Code surface for %s',
    (filename) => {
      const contents = 'pub fn title() -> &\'static str { "Line count" }'
      const editors = registry.required(editorsService)
      const editor = requireSuccess(
        editors.openEditor(`/project/${filename}`, contents)
      )
      const view = codeSurface(editors, editor)
      expect(editor.classification.value?.languageId).toBe('rust')
      expect(view.state.facet(language)).toBe(rustLanguage)

      function styles() {
        const tree = ensureSyntaxTree(view.state, contents.length, 100)
        if (!tree) throw new Error('Expected a Rust syntax tree')
        const ranges = new Map<string, string>()
        highlightTree(
          tree,
          { style: (tags) => highlightingFor(view.state, tags) ?? null },
          (from, to, style) => ranges.set(contents.slice(from, to), style)
        )
        return ranges
      }

      const light = styles()
      expect(light.get('fn')).toBeTruthy()
      expect(light.get('"Line count"')).toBeTruthy()
      expect(light.get('fn')).not.toBe(light.get('"Line count"'))

      view.dispatch({
        effects: StateEffect.appendConfig.of(
          Prec.highest(EditorView.theme({}, { dark: true }))
        ),
      })
      expect(styles().get('fn')).not.toBe(light.get('fn'))
    }
  )
})
