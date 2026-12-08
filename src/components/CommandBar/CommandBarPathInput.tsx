import { use, useEffect, useMemo, useRef, useState } from 'react'

import { ActionButton } from '@src/components/ActionButton'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'
import {
  type ProjectImportSource,
  projectImportSourceFromDrop,
} from '@src/lib/homeProjects/importProject'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { reportRejection, trap } from '@src/lib/trap'
import { isArray, toSync } from '@src/lib/utils'
import { useSelector } from '@xstate/react'
import type { OpenDialogOptions } from 'electron'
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
  const wasmInstance = use(wasmPromise)
  const commandBarState = commands.useState()
  const inputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const projectPicker = arg.picker === 'project'
  const electron = projectPicker ? undefined : window.electron
  const [selection, setSelection] = useState<
    File | ProjectImportSource | undefined
  >(() => {
    const value = commandBarState.context.argumentsToSubmit[arg.name]
    if (projectPicker) return value as ProjectImportSource | undefined
    return value instanceof File ? value : undefined
  })
  const argMachineContext = useSelector(
    arg.machineActor,
    machineContextSelector
  )
  const defaultValue = useMemo(
    () =>
      arg.defaultValue
        ? arg.defaultValue instanceof Function
          ? arg.defaultValue(
              commandBarState.context,
              argMachineContext,
              wasmInstance
            )
          : arg.defaultValue
        : '',
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
    [arg.defaultValue, commandBarState.context, argMachineContext, wasmInstance]
  )

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const value = electron ? inputRef.current?.value : selection
    if (value) onSubmit(value)
  }

  async function pickFile() {
    if (!electron) {
      fileInputRef.current?.click()
      return
    }
    // In desktop end-to-end tests we can't control the file picker,
    // so we seed the new directory value in the element's dataset
    const inputRefVal = inputRef.current?.dataset.testValue
    if (inputRef.current && inputRefVal && !isArray(inputRefVal)) {
      inputRef.current.value = inputRefVal
    } else if (inputRef.current) {
      const configuration: OpenDialogOptions = {
        properties: ['openFile'],
        title: 'Pick a file to load into the current project',
      }

      if (arg.filters) {
        configuration.filters = arg.filters
      }

      const newPath = await electron.open(configuration)
      if (newPath.canceled) return
      inputRef.current.value = newPath.filePaths[0]
    } else {
      return new Error("Couldn't find inputRef")
    }
  }

  // Open the picker when entering this argument; desktop tests use seeded paths.
  useEffect(() => {
    if (!projectPicker && electron?.process.env.NODE_ENV !== 'test') {
      toSync(pickFile, reportRejection)()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  return (
    <form
      {...noAutofillFormProps}
      id="arg-form"
      aria-label={projectPicker ? 'Project source' : undefined}
      onSubmit={handleSubmit}
      onDragOver={(event) => {
        if (!projectPicker || !event.dataTransfer.types.includes('Files'))
          return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        if (!projectPicker || !event.dataTransfer.types.includes('Files'))
          return
        event.preventDefault()
        event.stopPropagation()
        const dropped = projectImportSourceFromDrop(event.dataTransfer)
        if (trap(dropped)) return
        setSelection(dropped)
      }}
    >
      <div className="flex items-center mx-4 my-4 border-b border-b-chalkboard-100 dark:border-b-chalkboard-80">
        <label
          htmlFor="cmd-bar-path-input"
          data-testid="cmd-bar-arg-name"
          className="capitalize px-2 py-1 bg-chalkboard-100 dark:bg-chalkboard-80 text-chalkboard-10"
        >
          {arg.displayName || arg.name}
        </label>
        <input
          {...noAutofillInputProps}
          type="text"
          data-testid="cmd-bar-arg-value"
          id="cmd-bar-path-input"
          aria-describedby={
            arg.description ? 'cmd-bar-path-description' : undefined
          }
          name={arg.inputType}
          ref={inputRef}
          required
          className="min-w-0 flex-grow px-2 py-1 !bg-transparent focus:outline-none"
          placeholder={projectPicker ? undefined : 'Choose a file'}
          readOnly={!electron}
          defaultValue={electron ? defaultValue : undefined}
          value={electron ? undefined : selection?.name || ''}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && event.metaKey) {
              stepBack()
            }
          }}
        />
        {!electron && (
          <input
            ref={(input) => {
              fileInputRef.current = input
              if (input && projectPicker) input.webkitdirectory = true
            }}
            type="file"
            aria-label={
              projectPicker ? 'Choose project folder' : 'Choose a file'
            }
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              if (file && projectPicker) {
                const [name] = webSafePathSplit(file.webkitRelativePath)
                setSelection({
                  kind: 'folder',
                  name,
                  files: Array.from(event.currentTarget.files ?? []),
                })
              } else if (file) {
                setSelection(file)
              }
              event.currentTarget.value = ''
            }}
          />
        )}
        <ActionButton
          Element="button"
          type="button"
          tabIndex={0}
          aria-label={projectPicker ? 'Browse' : 'Open file'}
          onClick={toSync(pickFile, reportRejection)}
          className="p-0 m-0 border-none hover:bg-primary/10 focus:bg-primary/10 dark:hover:bg-primary/20 dark:focus::bg-primary/20"
          data-testid="cmd-bar-arg-file-button"
          iconEnd={{
            icon: projectPicker ? 'folder' : 'file',
            size: 'sm',
            className: 'p-1',
          }}
        >
          {projectPicker ? 'Browse' : 'Open file'}
        </ActionButton>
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
