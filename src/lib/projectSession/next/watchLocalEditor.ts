import { Transaction } from '@codemirror/state'
import { batch, effect } from '@preact/signals-core'
import { normalizeLineEndings } from '@src/lib/codeEditor'
import type { Editor } from '@src/lib/editors/registry/contract'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'

export function watchLocalEditor(
  session: OpenProjectSession,
  editor: Editor,
  saving: EditorSave
) {
  const electron = window.electron
  const project = session.project.peek()
  if (!electron?.watchFileOn || project.storage?.type === 'cloud') return
  const root = project.contents.path
  return effect(() => {
    const src = editor.src.value
    if (!src) return
    const relative = getContainedRelativePath(
      { relative: fsZds.relative, sep: fsZds.sep },
      root,
      src
    )
    if (!relative) return
    const key = uuidv4()
    let revision = 0
    const clean = () => {
      if (
        session.signal.aborted ||
        editor.signal.aborted ||
        editor.src.peek() !== src
      )
        return false
      const state = saving.state(editor).peek()
      return !state.dirty && !state.saving && !editor.readOnly.peek()
    }
    const refresh = async () => {
      const request = ++revision
      if (!clean()) return
      const doc = editor.state.doc
      const text = normalizeLineEndings(await session.files.read(relative))
      if (request !== revision || editor.state.doc !== doc || !clean()) return
      const changes = buildMinimalDocumentChange(editor.contents.peek(), text)
      if (!changes) return
      batch(() => {
        editor.dispatch({
          changes,
          annotations: Transaction.addToHistory.of(false),
        })
        saving.adopt(editor, text)
      })
    }
    electron.watchFileOn(src, key, (event) => {
      if (event === 'change') void refresh().catch(reportRejection)
    })
    return () => {
      revision++
      electron.watchFileOff(src, key)
    }
  })
}
