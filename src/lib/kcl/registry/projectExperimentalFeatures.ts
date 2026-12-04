import { isolateHistory } from '@codemirror/commands'
import { getSettingsAnnotation } from '@src/lang/queryAst'
import { changeExperimentalFeatures, parse, resultIsOk } from '@src/lang/wasm'
import type { Editor } from '@src/lib/editors/registry/contract'
import { createExperimentalFeaturesCommand } from '@src/lib/kcl/modeling/experimentalFeaturesCommand'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import { PROJECT_MENU_SCOPE } from '@src/lib/projectSession/registry/menuCommands'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { isErr, reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { useEffect, useRef } from 'react'
import { useSignals } from '@preact/signals-react/runtime'

/** Offer the command for the active project document even before Modeling can run it. */
export function useProjectExperimentalFeaturesCommand({
  commands,
  editor,
  wasm,
  save,
  render,
  projectLifetime,
}: {
  commands: Pick<CommandSystemService, 'send'>
  editor: Editor | undefined
  wasm: Promise<ModuleType> | undefined
  save: EditorSave | undefined
  render: (() => Promise<void>) | undefined
  projectLifetime: AbortSignal
}) {
  useSignals()
  const renderCurrent = useRef(render)
  renderCurrent.current = render
  const editable =
    editor?.classification.value?.languageId === 'kcl' && !editor.readOnly.value
  useEffect(() => {
    if (!editable || !editor || !wasm || !save) return
    const lifetime = new AbortController()
    const current = () =>
      !lifetime.signal.aborted &&
      !projectLifetime.aborted &&
      !editor.signal.aborted &&
      !editor.readOnly.peek()
    let remove: (() => void) | undefined
    wasm
      .then((instance) => {
        if (!current()) return
        const command = createExperimentalFeaturesCommand({
          scopes: [PROJECT_MENU_SCOPE],
          readLevel: () => {
            const parsed = parse(editor.contents.peek(), instance)
            if (isErr(parsed) || !resultIsOk(parsed)) return undefined
            const settings = getSettingsAnnotation(parsed.program, instance)
            return isErr(settings) ? undefined : settings.experimentalFeatures
          },
          setLevel: async (level) => {
            if (!current()) return new Error('The active KCL editor changed.')
            const before = editor.contents.peek()
            const next = changeExperimentalFeatures(before, level, instance)
            if (isErr(next)) return next
            const changes = buildMinimalDocumentChange(before, next)
            if (!changes) return undefined
            editor.dispatch({ changes, annotations: isolateHistory.of('full') })
            const error = await save.save(editor)
            if (error) return error
            if (current()) await renderCurrent.current?.()
            return undefined
          },
        })
        const data = { commands: [command] }
        commands.send({ type: 'Add commands', data })
        remove = () => commands.send({ type: 'Remove commands', data })
      })
      .catch(reportRejection)
    return () => {
      lifetime.abort()
      remove?.()
    }
  }, [commands, editable, editor, projectLifetime, save, wasm])
}
