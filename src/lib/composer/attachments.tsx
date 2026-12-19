import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { Menu } from '@headlessui/react'
import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import type {
  AttachmentTools,
  ComposerAttachmentSource,
  Surface,
} from '@src/lib/composer/registry/contract'
import styles from './Composer.module.css'

export function useFileDraft() {
  const [items, setItems] = useState<{ file: File; isPastedText: boolean }[]>(
    []
  )
  function append(files: File[], { isPastedText = false } = {}) {
    setItems((current) => {
      const next = [...current]
      const names = new Set(current.map((item) => item.file.name))
      for (const file of files) {
        const dot = file.name.lastIndexOf('.')
        const base = dot < 0 ? file.name : file.name.slice(0, dot)
        const ext = dot < 0 ? '' : file.name.slice(dot)
        let name = file.name
        for (let i = 1; names.has(name); i++) name = `${base}-${i}${ext}`
        names.add(name)
        next.push({
          file:
            name === file.name
              ? file
              : new File([file], name, {
                  type: file.type,
                  lastModified: file.lastModified,
                }),
          isPastedText,
        })
      }
      return next
    })
  }
  return {
    items,
    append,
    remove: (item: (typeof items)[number]) =>
      setItems((current) => current.filter((i) => i !== item)),
    clear: () =>
      setItems((current) => current.filter((item) => !items.includes(item))),
  }
}
type Draft = ReturnType<typeof useFileDraft>

export function useAttachments(
  sources: readonly ComposerAttachmentSource[],
  surface: Surface,
  context: EditorAreaGroup | undefined,
  draft: Draft,
  disabled: boolean,
  fail: (message: string) => void,
  focusEditor: () => void,
  preview?: (file: File, pasted: boolean) => ReactNode
) {
  const picker = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(0)
  function track(task: Promise<void>) {
    setLoading((n) => n + 1)
    void task.catch(error).finally(() => setLoading((n) => n - 1))
  }
  const [dragging, setDragging] = useState(false)
  const [dismissed, dismiss] = useState(new Map<string, unknown>())
  const menus = sources.flatMap(({ id, menu, command }) => {
    if (command)
      return [
        {
          id,
          label: command.displayName,
          run: async ({ attach }: AttachmentTools) => {
            const file = await command.onSubmit()
            if (file) attach([file])
          },
        },
      ]
    return menu ? [{ id, ...menu }] : []
  })
  const pins = sources.flatMap(({ id, automatic }) => {
    const pin = automatic?.(context, surface)
    return pin ? [{ id, ...pin }] : []
  })
  const visible = pins.filter(
    (p) => !dismissed.has(p.id) || !Object.is(dismissed.get(p.id), p.revision)
  )
  const files = [
    ...draft.items.map((i) => i.file),
    ...visible.flatMap((p) => ('file' in p ? [p.file] : [])),
  ]
  const references = visible.flatMap((p) =>
    'reference' in p ? [p.reference] : []
  )
  const text = visible.flatMap((p) => ('text' in p ? [p.text] : []))
  function error(reason: unknown) {
    fail(reason instanceof Error ? reason.message : 'Could not add attachment.')
  }
  function handle(event: DragEvent) {
    const { dataTransfer: data } = event
    const drop = sources.find((s) => s.drop?.accepts(data.types))?.drop
    if (!drop) return
    event.preventDefault()
    event.stopPropagation()
    setDragging(!disabled && event.type !== 'drop')
    if (disabled || event.type !== 'drop') return
    try {
      const result = drop.read(data)
      if (result instanceof Promise)
        track(result.then((files) => draft.append(files)))
      else draft.append(result)
    } catch (reason) {
      error(reason)
    }
  }
  const chips = [
    ...visible.map((pin) => ({
      key: pin.id,
      label: pin.label,
      content: pin.label,
      remove: () => dismiss((prev) => new Map(prev).set(pin.id, pin.revision)),
    })),
    ...draft.items.map((item, index) => ({
      key: 'file:' + item.file.name,
      label: item.file.type.startsWith('image/')
        ? 'image ' + (index + 1)
        : item.file.name,
      content: preview?.(item.file, item.isPastedText) ?? item.file.name,
      remove: () => draft.remove(item),
    })),
  ]
  return {
    files,
    references,
    text,
    loading: loading > 0,
    hasPins: pins.length > 0,
    clear() {
      draft.clear()
      dismiss(new Map())
    },
    events: {
      onDragEnterCapture: handle,
      onDragOverCapture: handle,
      onDropCapture: handle,
      onDragLeave: (e: DragEvent) => {
        if (
          !(e.relatedTarget instanceof Node) ||
          !e.currentTarget.contains(e.relatedTarget)
        )
          setDragging(false)
      },
      'data-dragging': dragging,
    },
    chips: chips.length > 0 && (
      <div className={styles.pins} aria-label="Attachments" role="group">
        {chips.map((chip) => (
          <div className={styles.pin} key={chip.key}>
            <div className="min-w-0 truncate">{chip.content}</div>
            <button
              type="button"
              disabled={disabled}
              aria-label={'Remove ' + chip.label}
              onClick={() => {
                chip.remove()
                focusEditor()
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    ),
    menu: menus.length > 0 && (
      <Menu as="div" className={styles.attachmentMenu}>
        <input
          hidden
          tabIndex={-1}
          type="file"
          multiple
          ref={picker}
          disabled={disabled}
          onChange={(e) => {
            if (!disabled) draft.append(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <Menu.Button
          className={styles.plus}
          aria-label="Add attachment"
          disabled={disabled}
        >
          <svg
            aria-hidden
            width="18"
            height="18"
            viewBox="0 0 20 20"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <path d="M3 10h14M10 3v14" />
          </svg>
        </Menu.Button>
        <Menu.Items
          className={styles.menu}
          data-up={surface === 'conversation'}
        >
          {menus.map(({ id, label, run }) => (
            <Menu.Item key={id}>
              {({ active }) => (
                <button
                  type="button"
                  data-active={active}
                  onClick={() => {
                    try {
                      const task = run({
                        attach: draft.append,
                        pick: (accept = '') => {
                          if (!picker.current) return
                          picker.current.accept = accept
                          picker.current.click()
                        },
                      })
                      if (task) track(task)
                    } catch (reason) {
                      error(reason)
                    }
                  }}
                >
                  {label}
                </button>
              )}
            </Menu.Item>
          ))}
        </Menu.Items>
      </Menu>
    ),
  }
}
