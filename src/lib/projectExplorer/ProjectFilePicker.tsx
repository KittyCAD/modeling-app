import { posix } from '@chainner/node-path'
import {
  autoUpdate,
  computePosition,
  offset,
  shift,
  size,
} from '@floating-ui/dom'
import { Combobox } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { importFileExtensions } from '@src/lang/wasmFileExtensions'
import { noAutofillInputProps } from '@src/lib/autofill'
import { toProjectRelativePath } from '@src/lib/paths'
import { projectFileIcon } from '@src/lib/projectExplorer/fileIcon'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'
import {
  type ProjectFileInputs,
  useProjectFiles,
} from '@src/lib/projectSession/next/ProjectFilesPane'
import { reportRejection } from '@src/lib/trap'

export default function ProjectFilePicker({
  trigger,
  inputs,
  file,
  close,
  reveal,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  inputs?: ProjectFileInputs
  file: string
  close: () => void
  reveal: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = trigger.current
    const menu = panel.current
    if (!anchor || !menu) return
    return autoUpdate(anchor, menu, () => {
      void computePosition(anchor, menu, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [
          offset(4),
          shift({ padding: 8 }),
          size({
            padding: 8,
            apply({ availableHeight }) {
              menu.style.maxHeight = `min(20rem, ${availableHeight}px)`
            },
          }),
        ],
      })
        .then(({ x, y }) => {
          Object.assign(menu.style, { left: x + 'px', top: y + 'px' })
        })
        .catch(reportRejection)
    })
  }, [trigger])

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="Switch project file"
      className="studio-menu studio-menu-neutral fixed z-50 flex w-72 max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-1 text-[13px]"
    >
      {inputs && <FileOptions inputs={inputs} file={file} close={close} />}
      <button
        type="button"
        onClick={() => {
          close()
          reveal()
        }}
        className="m-0 flex h-7 shrink-0 items-center gap-2 rounded-md border-0 bg-transparent px-2 text-[13px] text-default hover:bg-3/60"
      >
        <CustomIcon name="folderOpen" aria-hidden className="size-4 text-2" />
        Reveal in Project Files
      </button>
    </div>
  )
}

function FileOptions({
  inputs,
  file,
  close,
}: {
  inputs: ProjectFileInputs
  file: string
  close: () => void
}) {
  useSignals()
  const { children, snapshot, open, wasmInstance } = useProjectFiles(inputs)
  const id = useId()
  const [query, setQuery] = useState('')
  const root = snapshot.contents.path
  const options = useMemo(() => {
    const extensions = importFileExtensions(wasmInstance)
    return listProjectFiles(children)
      .map(({ name, path }) => {
        const relative = toProjectRelativePath(root, path)
        const folder = posix.dirname(relative)
        return {
          name,
          path,
          relative,
          folder: folder === '.' ? '' : folder + '/',
          icon: projectFileIcon(name, extensions),
        } as const
      })
      .sort(
        (a, b) =>
          a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name)
      )
  }, [children, root, wasmInstance])
  const search = query.trim().toLowerCase()
  const matches = options.filter(({ relative }) =>
    relative.toLowerCase().includes(search)
  )
  return (
    <Combobox
      value={file}
      onChange={(relative: string) => {
        const entry = matches.find((item) => item.relative === relative)
        if (!entry) return
        close()
        open(entry.path)
      }}
    >
      <label
        htmlFor={id}
        className="mb-1 flex h-8 shrink-0 items-center gap-2 border-b b-4 px-2 text-2"
      >
        <CustomIcon name="search" aria-hidden className="size-4" />
        <Combobox.Input
          {...noAutofillInputProps}
          id={id}
          autoFocus
          aria-label="Search project files"
          placeholder="Search files"
          displayValue={() => ''}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onFocus={(event) => {
            if (event.currentTarget.getAttribute('aria-expanded') === 'true')
              return
            event.currentTarget.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                bubbles: true,
                cancelable: true,
              })
            )
          }}
          onBlur={(event) => event.preventDefault()}
          onKeyDownCapture={(event) => {
            // Headless UI otherwise accepts the highlighted file on Tab or blur.
            if (event.key === 'Tab') event.stopPropagation()
            // With no active option, Headless UI clears the input but leaves the filter.
            if (event.key === 'Enter' && matches.length === 0) {
              event.stopPropagation()
              if (!event.nativeEvent.isComposing) event.preventDefault()
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              close()
            }
          }}
          className="m-0 min-w-0 flex-1 border-0 bg-transparent p-0 text-[13px] text-default outline-none"
        />
      </label>
      <Combobox.Options
        static
        as="div"
        aria-label="Project files"
        className="mb-1 min-h-0 overflow-y-auto overscroll-contain border-b b-4 pb-1"
        onMouseDown={(event) => event.preventDefault()}
      >
        {matches.map(({ name, folder, relative, icon }) => (
          <Combobox.Option
            key={relative}
            as="div"
            value={relative}
            title={relative}
            aria-label={relative}
            className="flex h-7 cursor-pointer select-none items-center gap-2 rounded-md px-2"
          >
            {({ selected }) => (
              <>
                <CustomIcon
                  name={icon}
                  aria-hidden
                  className="size-4 shrink-0 text-2"
                />
                <span className={`truncate ${selected ? 'font-semibold' : ''}`}>
                  {name}
                </span>
                {folder && (
                  <span className="max-w-[45%] truncate text-xs text-2">
                    {folder}
                  </span>
                )}
                {selected && (
                  <CustomIcon
                    name="checkmark"
                    aria-hidden
                    className="ml-auto size-4 shrink-0 text-primary"
                  />
                )}
              </>
            )}
          </Combobox.Option>
        ))}
        {!matches.length && (
          <div role="status" className="p-2 text-2">
            No matching files
          </div>
        )}
      </Combobox.Options>
    </Combobox>
  )
}
