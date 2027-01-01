import { useEffect, useMemo, useRef, useState } from 'react'
import { useSelectionLifecycle } from '@src/hooks/useSelectionLifecycle'
import type { KclManager } from '@src/lang/KclManager'
import { isSelections } from '@src/lib/selections'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import {
  filterDialogSelection,
  hasValue,
  type DialogField,
  type SelectionArgument,
} from '@src/components/ModelingDialog/arguments'

const emptySelection: Selections = { graphSelections: [], otherSelections: [] }

/** Only the active field owns scene selection; other fields keep their captured values. */
export function useDialogSelection({
  context,
  fields,
  values,
  save,
  kclManager,
  wasmPromise,
  selectionRanges,
  modelingSend,
}: {
  context: CommandBarContext
  fields: DialogField[]
  values: Record<string, unknown>
  save: (name: string, value: unknown) => void
  kclManager: KclManager
  wasmPromise: Promise<ModuleType>
  selectionRanges: Selections
  modelingSend: EngineSceneViewExtensionProps['modelingSend']
}) {
  const [activeName, setActiveName] = useState<string>()
  const activated = useRef(false)
  const activeArg = fields.find((field) => field.name === activeName)?.arg
  // A conditional field can disappear while it owns the scene selection.
  // Treat it as inactive immediately, then clear the stale state below.
  const effectiveActiveName = activeArg ? activeName : undefined
  const selection = useMemo(
    () =>
      activeArg?.inputType === 'selection'
        ? filterDialogSelection(
            selectionRanges,
            activeArg,
            kclManager.ast,
            kclManager.artifactGraph
          )
        : selectionRanges,
    [selectionRanges, activeArg, kclManager.ast, kclManager.artifactGraph]
  )

  useSelectionLifecycle({
    arg: activeArg,
    kclManager,
    wasmPromise,
    selection,
  })

  function select(name: string, arg: SelectionArgument) {
    if (effectiveActiveName === name) return
    if (
      context.argumentsToSubmit.nodeToEdit &&
      !arg.dialog?.allowSelectionEdit
    ) {
      return
    }
    if (effectiveActiveName)
      save(effectiveActiveName, structuredClone(selection))
    const saved = Object.hasOwn(values, name)
      ? values[name]
      : context.argumentsToSubmit[name]
    const next = isSelections(saved)
      ? saved
      : arg.clearSelectionFirst ||
          activated.current ||
          context.argumentsToSubmit.nodeToEdit
        ? emptySelection
        : selectionRanges
    modelingSend({
      type: 'Set selection',
      data: {
        selectionType: 'completeSelection',
        selection: filterDialogSelection(
          next,
          arg,
          kclManager.ast,
          kclManager.artifactGraph
        ),
      },
    })
    setActiveName(name)
    activated.current = true
  }

  function update(name: string, selection: Selections) {
    const field = fields.find((field) => field.name === name)
    if (
      context.argumentsToSubmit.nodeToEdit &&
      !field?.arg.dialog?.allowSelectionEdit
    ) {
      return
    }
    save(name, selection)
    if (name === effectiveActiveName) {
      modelingSend({
        type: 'Set selection',
        data: { selectionType: 'completeSelection', selection },
      })
    }
  }

  useEffect(() => {
    if (activeName && !activeArg) setActiveName(undefined)
  }, [activeArg, activeName])

  useEffect(() => {
    if (activated.current || context.argumentsToSubmit.nodeToEdit) return
    const field = fields.find((field) => field.arg.inputType === 'selection')
    if (field?.arg.inputType === 'selection') select(field.name, field.arg)
  })

  const draft = useMemo(
    () =>
      effectiveActiveName
        ? {
            ...values,
            [effectiveActiveName]: hasValue(selection) ? selection : undefined,
          }
        : values,
    [effectiveActiveName, selection, values]
  )
  return {
    activeName: effectiveActiveName,
    activeArg,
    selectionRanges: selection,
    draft,
    select,
    update,
  }
}
