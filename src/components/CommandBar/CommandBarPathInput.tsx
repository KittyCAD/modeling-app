import { use, useEffect, useRef, useState } from 'react'

import { ActionButton } from '@src/components/ActionButton'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import type { CommandArgument } from '@src/lib/commandTypes'
import {
  type ProjectImportSource,
  projectImportSourceFromDrop,
  projectImportSourceFromZip,
} from '@src/lib/homeProjects/importProject'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { reportRejection, trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import { useSelector } from '@xstate/react'
import type { AnyStateMachine, SnapshotFrom } from 'xstate'

// TODO: remove the need for this selector once we decouple all actors from React
const machineContextSelector = (snapshot?: SnapshotFrom<AnyStateMachine>) =>
  snapshot?.context

const browseButtonClasses =
  'whitespace-nowrap border-none hover:bg-primary/10 focus-visible:bg-primary/10 dark:hover:bg-primary/20 dark:focus-visible:bg-primary/20'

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
  const fileInputRef = useRef<HTMLInputElement>(null)
  const zipInputRef = useRef<HTMLInputElement>(null)
  const projectPicker = arg.picker === 'project'
  const electron = window.electron
  const usesNativePicker = !projectPicker && !!electron
  const browseLabel = projectPicker ? 'Choose folder' : 'Open file'
  const [selection, setSelection] = useState<
    string | File | ProjectImportSource | undefined
  >(() => {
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

  const browse = toSync(async () => {
    if (!usesNativePicker) {
      fileInputRef.current?.click()
      return
    }
    const { canceled, filePaths } = await electron.open({
      properties: ['openFile'],
      title: 'Pick a file to load into the current project',
      filters: arg.filters,
    })
    if (!canceled && filePaths[0]) setSelection(filePaths[0])
  }, reportRejection)

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = ''
    const [file] = files
    if (!file) return
    if (!projectPicker) {
      setSelection(file)
    } else if (input.webkitdirectory) {
      const [name] = webSafePathSplit(file.webkitRelativePath)
      setSelection({ kind: 'folder', name, files })
    } else {
      const source = projectImportSourceFromZip(file)
      if (source) setSelection(source)
      else trap(new Error('Choose a ZIP archive.'))
    }
  }

  function handleDragOver(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDrop(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    const source = projectImportSourceFromDrop(event.dataTransfer)
    if (!trap(source)) setSelection(source)
  }

  useEffect(() => {
    if (!projectPicker && electron?.process.env.NODE_ENV !== 'test') {
      browse()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  return (
    <form
      {...noAutofillFormProps}
      id="arg-form"
      aria-label={projectPicker ? 'Project source' : undefined}
      onSubmit={(event) => {
        event.preventDefault()
        if (value) onSubmit(value)
      }}
      onDragOver={projectPicker ? handleDragOver : undefined}
      onDrop={projectPicker ? handleDrop : undefined}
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
        <input
          {...noAutofillInputProps}
          type="text"
          data-testid="cmd-bar-arg-value"
          id="cmd-bar-path-input"
          aria-describedby={
            arg.description ? 'cmd-bar-path-description' : undefined
          }
          name={arg.inputType}
          required
          className="min-w-0 flex-grow px-2 py-1 !bg-transparent focus:outline-none"
          placeholder={projectPicker ? 'No source selected' : 'Choose a file'}
          readOnly={!usesNativePicker}
          value={typeof value === 'string' ? value : value.name}
          onChange={(event) => setSelection(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && event.metaKey) {
              stepBack()
            }
          }}
        />
        {!usesNativePicker && (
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
            onChange={handleFileChange}
          />
        )}
        {projectPicker && (
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            aria-label="Choose project ZIP"
            hidden
            onChange={handleFileChange}
          />
        )}
        <div className="ms-auto flex shrink-0 items-center gap-1">
          <ActionButton
            Element="button"
            type="button"
            tabIndex={0}
            aria-label={browseLabel}
            onClick={browse}
            className={browseButtonClasses}
            data-testid="cmd-bar-arg-file-button"
            iconEnd={{
              icon: projectPicker ? 'folder' : 'file',
              size: 'sm',
              className: 'p-1',
            }}
          >
            {browseLabel}
          </ActionButton>
          {projectPicker && (
            <ActionButton
              Element="button"
              type="button"
              tabIndex={0}
              aria-label="Choose ZIP"
              onClick={() => zipInputRef.current?.click()}
              className={browseButtonClasses}
              iconEnd={{ icon: 'file', size: 'sm', className: 'p-1' }}
            >
              Choose ZIP
            </ActionButton>
          )}
        </div>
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
