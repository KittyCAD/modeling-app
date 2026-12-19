import { use, useState } from 'react'
import { noAutofillFormProps } from '@src/lib/autofill'
import { PathControl, projectDrop } from '@src/lib/homeProjects/PathControl'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'
import type { ProjectImportSource } from '@src/lib/homeProjects/importProject'
import { useSelector } from '@xstate/react'
import type { AnyStateMachine, SnapshotFrom } from 'xstate'

// TODO: remove the need for this selector once we decouple all actors from React
const machineContextSelector = (snapshot?: SnapshotFrom<AnyStateMachine>) =>
  snapshot?.context

function CommandBarPathInput({
  arg,
  stepBack,
  onSubmit,
}: {
  arg: CommandArgument<unknown> & {
    inputType: 'path'
    name: string
  }
  stepBack: () => void
  onSubmit: (event: unknown) => void
}) {
  const { wasmPromise, commands } = useApp()
  const { context } = commands.useState()
  const projectPicker = arg.picker === 'project'
  const electron = window.electron
  const usesNativePicker = !projectPicker && !!electron
  const [selection, setSelection] = useState<unknown>(() => {
    if (usesNativePicker) return undefined
    const value = context.argumentsToSubmit[arg.name]
    if (projectPicker) return value as ProjectImportSource | undefined
    return value instanceof File ? value : undefined
  })
  const machineContext = useSelector(arg.machineActor, machineContextSelector)
  const defaultValue =
    usesNativePicker && typeof arg.defaultValue === 'function'
      ? arg.defaultValue(context, machineContext, use(wasmPromise))
      : arg.defaultValue
  const value =
    selection ??
    (usesNativePicker && typeof defaultValue === 'string' ? defaultValue : '')

  return (
    <form
      {...noAutofillFormProps}
      id="arg-form"
      aria-label={projectPicker ? 'Project source' : undefined}
      onSubmit={(event) => {
        event.preventDefault()
        if (value) onSubmit(value)
      }}
      {...(projectPicker ? projectDrop(setSelection) : {})}
    >
      <div className="flex items-center mx-4 my-4 border-b border-b-chalkboard-100 dark:border-b-chalkboard-80">
        <label
          htmlFor="cmd-bar-path-input"
          data-testid="cmd-bar-arg-name"
          className={
            arg.hideInputLabel
              ? 'sr-only'
              : 'capitalize px-2 py-1 bg-chalkboard-100 dark:bg-chalkboard-80 text-chalkboard-10'
          }
        >
          {arg.displayName || arg.name}
        </label>
        <PathControl
          arg={arg}
          value={value}
          setSelection={setSelection}
          stepBack={stepBack}
          input={{
            id: 'cmd-bar-path-input',
            name: arg.inputType,
            required: true,
            'data-testid': 'cmd-bar-arg-value',
            'aria-describedby': arg.description
              ? 'cmd-bar-path-description'
              : undefined,
          }}
        />
      </div>
      {arg.description && (
        <p
          id="cmd-bar-path-description"
          className="mx-4 mb-4 mt-2 select-text text-sm leading-relaxed text-chalkboard-70 dark:text-chalkboard-40"
        >
          {arg.description}
        </p>
      )}
    </form>
  )
}

export default CommandBarPathInput
