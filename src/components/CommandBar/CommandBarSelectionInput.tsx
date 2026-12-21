import { useCommandSnapshot } from '@src/lib/editorDialogs/useCommandSnapshot'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useSelectionLifecycle } from '@src/hooks/useSelectionLifecycle'
import type { SelectionFieldScene } from '@src/hooks/useSelectionLifecycle'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import { coerceSelectionsForBodyOnlySelectionTypes } from '@src/lang/std/selectionCoercion'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'
import {
  canSubmitSelectionArg,
  getSelectionCountByType,
  getSelectionTypeDisplayText,
  getSemanticSelectionType,
} from '@src/lib/selections'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { Marked } from '@ts-stack/markdown'

function CommandBarSelectionInput({
  arg,
  stepBack,
  onSubmit,
  executingEditor: kclManager,
}: {
  arg: CommandArgument<unknown> & { inputType: 'selection'; name: string }
  stepBack: () => void
  onSubmit: (data: unknown) => void
  executingEditor: SelectionFieldScene &
    ControllerTarget &
    Pick<ModelingResults, 'astSignal' | 'artifactGraph'>
}) {
  const { commands } = useApp()

  const inputRef = useRef<HTMLInputElement>(null)
  const commandBarState = commands.useState()
  const [hasSubmitted, setHasSubmitted] = useState(false)
  const rawSelection = useCommandSnapshot(arg.machineActor)?.context
    ?.selectionRanges
  const selection = useMemo(
    () =>
      coerceSelectionsForBodyOnlySelectionTypes(
        rawSelection,
        arg.selectionTypes,
        kclManager.artifactGraph
      ),
    [rawSelection, arg.selectionTypes, kclManager.artifactGraph]
  )
  const isArgRequired =
    arg.required instanceof Function
      ? arg.required(commandBarState.context)
      : arg.required
  const hasSelection = Boolean(
    selection &&
      selection.graphSelections.length + selection.otherSelections.length
  )
  const canSubmitSelection =
    (arg.allowCodeReferences && !isArgRequired) ||
    canSubmitSelectionArg(
      getSelectionCountByType(
        kclManager.astSignal.value,
        selection,
        kclManager.artifactGraph
      ),
      arg,
      selection
    )

  useSelectionLifecycle({
    arg,
    kclManager,
    showPlanes: !canSubmitSelection,
  })

  useEffect(() => {
    inputRef.current?.focus()
  }, [selection, inputRef])

  // Fast-forward through this arg if it's marked as skippable
  // and we have a valid selection already
  useEffect(() => {
    const argValue = commandBarState.context.argumentsToSubmit[arg.name]
    if (canSubmitSelection && arg.skip && argValue === undefined) {
      handleSubmit()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [arg.name, canSubmitSelection])

  function handleChange() {
    inputRef.current?.focus()
  }

  function handleSubmit(e?: React.FormEvent<HTMLFormElement>) {
    e?.preventDefault()

    if (!canSubmitSelection) {
      setHasSubmitted(true)
      return
    }

    /**
     * Now that arguments like this can be optional, we need to
     * construct an empty selection if it's not required to get it past our validation.
     */
    const resolvedSelection: Selections | undefined = isArgRequired
      ? selection
      : selection || {
          graphSelections: [],
          otherSelections: [],
        }

    onSubmit(resolvedSelection)
  }

  // Clear selection if needed
  useEffect(() => {
    if (arg.clearSelectionFirst) {
      kclManager.controller?.send({
        type: 'Set selection',
        data: {
          selectionType: 'singleCodeCursor',
          selection: {},
        },
      })
    }
  }, [arg, kclManager])

  // Watch for outside teardowns of this component
  // (such as clicking another argument in the command palette header)
  // and quickly save the current selection if we can
  useEffect(() => {
    return () => {
      const resolvedSelection: Selections | undefined = isArgRequired
        ? selection
        : selection || {
            graphSelections: [],
            otherSelections: [],
          }

      if (!arg.clearSelectionFirst && canSubmitSelection && resolvedSelection) {
        onSubmit(resolvedSelection)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  return (
    <form {...noAutofillFormProps} id="arg-form" onSubmit={handleSubmit}>
      <label
        className={
          'relative flex flex-col mx-4 my-4 ' +
          (!hasSubmitted || canSubmitSelection || 'text-destroy-50')
        }
      >
        {canSubmitSelection && hasSelection
          ? getSelectionTypeDisplayText(
              kclManager.astSignal.value,
              selection,
              kclManager.artifactGraph
            ) + ' selected'
          : `Please select ${
              arg.multiple ? 'one or more ' : 'one '
            }${getSemanticSelectionType(arg.selectionTypes).join(' or ') || (arg.multiple ? 'objects' : 'object')}`}
        <span data-testid="cmd-bar-arg-name" className="sr-only">
          {arg.name}
        </span>
        <input
          {...noAutofillInputProps}
          id="selection"
          name="selection"
          ref={inputRef}
          required
          data-testid="cmd-bar-arg-value"
          placeholder="Select an entity with your mouse"
          className="absolute inset-0 w-full h-full opacity-0 cursor-default"
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && event.metaKey) {
              stepBack()
            } else if (event.key === 'Escape') {
              commands.send({ type: 'Close' })
            }
          }}
          onChange={handleChange}
          value={JSON.stringify(selection || {})}
        />
      </label>
      {arg.description && (
        <div
          className="mx-4 mb-4 mt-2 text-sm leading-relaxed text-chalkboard-70 dark:text-chalkboard-40 parsed-markdown [&_strong]:font-semibold [&_strong]:text-chalkboard-90 dark:[&_strong]:text-chalkboard-20"
          dangerouslySetInnerHTML={{
            __html: Marked.parse(arg.description, {
              gfm: true,
              breaks: true,
            }),
          }}
        />
      )}
    </form>
  )
}

export default CommandBarSelectionInput
