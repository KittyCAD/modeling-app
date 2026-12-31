import { useEffect, useRef } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { noAutofillInputProps } from '@src/lib/autofill'
import type { CommandArgument } from '@src/lib/commandTypes'
import type { ArgumentRenderer } from '@src/lib/composer/registry/contract'
import {
  projectImportSourceFromDrop,
  projectImportSourceFromZip,
} from '@src/lib/homeProjects/importProject'
import { webSafePathSplit } from '@src/lib/pathUtils'
import { reportRejection, trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'

const browseButtonClasses =
  'whitespace-nowrap border-none hover:bg-primary/10 focus-visible:bg-primary/10 dark:hover:bg-primary/20 dark:focus-visible:bg-primary/20'

export function projectDrop(setSelection: (value: unknown) => void) {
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

  return { onDrop: handleDrop, onDragOver: handleDragOver }
}

export const pathInput: ArgumentRenderer = {
  id: 'path',
  Component: ({ field: { arg, value }, props, update }) =>
    arg.inputType === 'path' ? (
      <div {...(arg.picker === 'project' ? projectDrop(update) : {})}>
        <PathControl
          arg={arg}
          value={value}
          setSelection={update}
          input={props}
        />
      </div>
    ) : null,
}

/** The picker reports the original File or project source, never its display label. */
export function PathControl({
  arg,
  value,
  setSelection,
  input,
  stepBack,
}: {
  arg: CommandArgument<unknown> & { inputType: 'path' }
  value: unknown
  setSelection: (value: unknown) => void
  input: React.InputHTMLAttributes<HTMLInputElement> & { 'data-testid': string }
  stepBack?: () => void
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const zipInputRef = useRef<HTMLInputElement>(null)
  const projectPicker = arg.picker === 'project'
  const electron = window.electron
  const usesNativePicker = !projectPicker && !!electron
  const browseLabel = projectPicker ? 'Choose folder' : 'Open file'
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

  useEffect(() => {
    if (
      stepBack &&
      !projectPicker &&
      electron?.process.env.NODE_ENV !== 'test'
    ) {
      browse()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  const label =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'name' in value
        ? String(value.name)
        : ''
  return (
    <div className="flex min-w-0 items-center flex-wrap gap-1">
      <input
        {...noAutofillInputProps}
        {...input}
        className="min-w-0 flex-grow px-2 py-1 !bg-transparent focus:outline-none"
        placeholder={projectPicker ? 'No source selected' : 'Choose a file'}
        readOnly={!usesNativePicker}
        value={label}
        onChange={(event) => setSelection(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Backspace' && event.metaKey) {
            stepBack?.()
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
          aria-label={projectPicker ? 'Choose project folder' : 'Choose a file'}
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
  )
}
