import type { Themes } from '@src/lib/theme'
import type { CommandDialog } from '@src/lib/commands/commandBar'
import { EditorDialogFrame } from '@src/lib/editors/dialogs/EditorDialogFrame'
import { CommandHelp } from '@src/components/ModelingDialog/CommandHelp'
import { ModelingDialogFields } from '@src/components/ModelingDialog/ModelingDialogView'
import { ModelingArgumentFields } from '@src/components/ModelingDialog/ModelingArgumentFields'
import { useSignals } from '@preact/signals-react/runtime'
import type { RefObject, ComponentProps } from 'react'
import { useEffect, useRef, useState } from 'react'
import { DialogSelectionList } from '@src/components/ModelingDialog/DialogSelectionList'
import type { KclExpressionInputContext } from '@src/components/CommandBar/CommandKclInput'
import type { SelectionFieldScene } from '@src/hooks/useSelectionLifecycle'
import type { SelectionReferenceHost } from '@src/hooks/useSelectionReferences'
import type { CommandInputValidationState } from '@src/lib/commandTypes'
import { isErr, trap } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { CommandScopeService } from '@src/registry/contracts/commands'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import {
  type DialogField,
  type SelectionArgument,
  getDialogFields,
  hasValue,
  initializeArguments,
  resolveArguments,
} from '@src/components/ModelingDialog/arguments'
import { useDialogSelection } from '@src/components/ModelingDialog/useDialogSelection'

export default function ModelingDialog({
  containerRef,
  model,
  cameraControls,
  dialog,
  theme,
  wasmPromise,
  commandScopes,
  selectionRanges,
  modelingSend,
  bindSelectionField,
}: {
  containerRef: RefObject<HTMLElement | null>
  model: KclExpressionInputContext &
    SelectionFieldScene &
    SelectionReferenceHost
  cameraControls: ComponentProps<
    typeof ModelingArgumentFields
  >['cameraControls']
  dialog: CommandDialog
  theme: Themes
  wasmPromise: Promise<ModuleType>
  commandScopes?: CommandScopeService
  selectionRanges: Selections
  modelingSend: EngineSceneViewExtensionProps['modelingSend']
  bindSelectionField?: (field: {
    name: string
    arg: SelectionArgument
  }) => () => void
}) {
  useSignals()
  const commandContext = dialog.context.value
  const { selectedCommand: command } = commandContext
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [validity, setValidity] = useState<Record<string, boolean>>({})
  const [initializing, setInitializing] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const mounted = useRef(true)
  const initialContext = useRef(commandContext)
  const fields = getDialogFields({
    ...commandContext,
    argumentsToSubmit: { ...commandContext.argumentsToSubmit, ...values },
  })
  const save = (name: string, value: unknown) =>
    setValues((previous) => ({ ...previous, [name]: value }))
  const updateValidation = (name: string, next: CommandInputValidationState) =>
    setValidity((previous) => {
      const canSubmit = next.canSubmit && !next.isChecking
      return previous[name] === canSubmit
        ? previous
        : { ...previous, [name]: canSubmit }
    })
  const selection = useDialogSelection({
    context: commandContext,
    fields,
    values,
    save,
    kclManager: model,
    selectionRanges,
    modelingSend,
  })
  useEffect(() => {
    if (selection.activeName && selection.activeArg?.inputType === 'selection')
      return bindSelectionField?.({
        name: selection.activeName,
        arg: selection.activeArg,
      })
  }, [bindSelectionField, selection.activeName, selection.activeArg])
  const context = {
    ...commandContext,
    argumentsToSubmit: {
      ...commandContext.argumentsToSubmit,
      ...selection.draft,
    },
  }
  useEffect(() => {
    dialog.changed()
  }, [dialog, selection.draft])
  const visible = getDialogFields(context)
  const firstFieldName = visible.find(
    ({ arg }) =>
      !arg.dialog?.advanced &&
      !(arg.inputType === 'selection' && context.argumentsToSubmit.nodeToEdit)
  )?.name

  useEffect(() => {
    let cancelled = false
    mounted.current = true
    void initializeArguments(initialContext.current)
      .then((defaults) => {
        if (!cancelled) {
          setValues((previous) => ({ ...defaults, ...previous }))
          setInitializing(false)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          trap(error)
          setInitializing(false)
        }
      })
    return () => {
      cancelled = true
      mounted.current = false
    }
  }, [])

  const checking = dialog.checking.value
  const invalid = visible.some(({ name, arg, required }) => {
    switch (arg.inputType) {
      case 'kcl':
      case 'vector2d':
      case 'vector3d':
        return validity[name] === false
      case 'camera':
        return (
          validity[name] === false ||
          (required && !hasValue(context.argumentsToSubmit[name]))
        )
      case 'selection':
      case 'boolean':
      case 'options':
      case 'color':
      case 'tagDeclarator':
      case 'string':
      case 'number':
      case 'text':
      case 'path':
        return required && !hasValue(context.argumentsToSubmit[name])
    }
  })

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!command || initializing || submitting || checking || invalid) return
    const isCurrent = () => {
      const current = dialog.context.peek()
      return (
        mounted.current &&
        current.selectedCommand === command &&
        current.argumentsToSubmit === commandContext.argumentsToSubmit
      )
    }
    setSubmitting(true)
    try {
      const resolved = await resolveArguments(
        commandContext,
        selection.draft,
        model.rustContext,
        model.astSignal.value,
        model.artifactGraph
      )
      if (!isCurrent()) return
      if (isErr(resolved)) {
        trap(resolved)
        return
      }
      dialog.submit(resolved)
    } catch (error) {
      if (isCurrent()) trap(error)
    } finally {
      if (mounted.current) setSubmitting(false)
    }
  }

  const renderFields = (fields: DialogField[]) => (
    <ModelingArgumentFields
      fields={fields}
      context={context}
      submittedValues={commandContext.argumentsToSubmit}
      model={model}
      artifactGraph={model.artifactGraph}
      theme={theme}
      wasmPromise={wasmPromise}
      commandScopes={commandScopes}
      selection={selection}
      save={save}
      updateValidation={updateValidation}
      firstFieldName={firstFieldName}
      cameraControls={cameraControls}
      renderSelectionList={(value, onChange) => (
        <DialogSelectionList
          kclManager={model}
          wasmPromise={wasmPromise}
          selectionRanges={value}
          onChange={onChange}
        />
      )}
    />
  )
  if (!command) return null
  return (
    <EditorDialogFrame
      containerRef={containerRef}
      command={command}
      commandHelp={<CommandHelp command={command} />}
      canSubmit={!initializing && !submitting && !checking && !invalid}
      checking={checking || submitting}
      error={commandContext.reviewValidationError}
      onCancel={dialog.close}
      onSubmit={(event) => {
        void submit(event)
      }}
    >
      <ModelingDialogFields
        fields={visible}
        initializing={initializing}
        renderFields={renderFields}
      />
    </EditorDialogFrame>
  )
}
