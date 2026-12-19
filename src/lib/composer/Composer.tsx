import { useSignals } from '@preact/signals-react/runtime'
import {
  ComposerDictation,
  type DictationPreference,
} from '@src/lib/composer/ComposerDictation'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, placeholder as hint } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { keymap } from '@codemirror/view'
import {
  useId,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEventHandler,
  type ReactNode,
} from 'react'
import type {
  ComposerAction,
  ComposerControl,
  ComposerInput,
  ComposerAttachmentSource,
  ComposerBehavior,
  Surface,
} from '@src/lib/composer/registry/contract'
import { useAttachments, useFileDraft } from '@src/lib/composer/attachments'
import styles from './Composer.module.css'

export interface Props {
  dictation?: DictationPreference
  commands?: ComposerInput['commands']
  surface: Surface
  label: string
  placeholder?: string
  testId?: string
  autoFocus?: boolean
  disabled?: boolean
  behaviors: readonly ComposerBehavior[]
  onClose?: () => void
  onPasteCapture?: ClipboardEventHandler
  onDraftChange?: (text: string) => void
  sendLabel?: string
  initialText?: string
  onSubmit?: ComposerAction['run']
  attachmentSources?: readonly ComposerAttachmentSource[]
  fileDraft?: ReturnType<typeof useFileDraft>
  preview?: (file: File, pasted: boolean) => ReactNode
  controls?: readonly ComposerControl[]
  sendId?: string
  allowEmpty?: boolean
  hideSend?: boolean
}

function options(props: Props) {
  return [
    EditorView.editable.of(!props.disabled),
    hint(props.placeholder ?? ''),
    props.behaviors.flatMap((item) => item.extensions ?? []),
  ]
}

/** Every mount owns an editor and undo stack. Providers can change without resetting the draft. */
export function Composer(props: Props) {
  useSignals()
  const { surface, label, testId, behaviors, disabled, onClose } = props
  const [text, setText] = useState(props.initialText ?? '')
  const [selectedId, select] = useState<string>()
  const [pending, setPending] = useState(false)
  const [dictating, setDictating] = useState(false)
  const [error, setError] = useState('')
  const list = useId()
  const root = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const initial = useRef(props)
  const handle = useRef<(event: KeyboardEvent) => boolean>(() => false)
  const busy = useRef(false)
  const extensions = useRef<readonly Extension[]>([])
  const compartment = useRef(new Compartment()).current
  function insert(from: number, to: number, value: string) {
    const editor = view.current
    if (!editor) return
    editor.dispatch({
      changes: { from, to, insert: value },
      selection: { anchor: from + value.length },
    })
    editor.focus()
  }
  const localDraft = useFileDraft()
  const attachments = useAttachments(
    Array.from(
      new Map(props.attachmentSources?.map((s) => [s.id, s])).values()
    ),
    surface,
    behaviors.find((b) => b.attachmentContext)?.attachmentContext?.(),
    props.fileDraft ?? localDraft,
    !!disabled || pending,
    setError,
    props.preview ?? behaviors.find((b) => b.preview)?.preview
  )
  const hasFiles = (props.fileDraft ?? localDraft).items.length > 0
  const input = {
    attach: (props.fileDraft ?? localDraft).append,
    text,
    surface,
    insert,
    hasFiles,
    commands: props.commands,
  }
  const menu = behaviors
    .map((b) => b.menu?.(input))
    .find((result) => result !== undefined)
  const actions = menu
    ? [...menu]
    : hasFiles
      ? []
      : behaviors.flatMap((b) => b.actions?.(input) ?? [])
  if (!menu && !props.onSubmit)
    actions.push(...behaviors.flatMap((b) => b.fallback?.(input) ?? []))
  if (!menu && props.onSubmit && text.trim() && actions.length)
    actions.push({
      id: 'send',
      label: 'Send message',
      message: true,
      run: props.onSubmit,
    })
  const first = actions.findIndex((a) => !a.disabled && !a.explicit)
  const position = actions.findIndex((a) => a.id === selectedId)
  const selected = position < 0 ? undefined : position
  const index =
    selected !== undefined && actions[selected] && !actions[selected].disabled
      ? selected
      : first
  const active = actions[index]
  async function execute(action?: ComposerAction) {
    if (
      attachments.loading ||
      dictating ||
      disabled ||
      busy.current ||
      (!action && menu !== undefined) ||
      action?.disabled
    )
      return
    const editor = view.current
    if (!editor) return
    if (
      !action &&
      (!props.onSubmit || (!text.trim() && !props.allowEmpty && !hasFiles))
    )
      return
    busy.current = true
    setPending(true)
    setError('')
    try {
      let message = text
      if (!action || action.message)
        for (const behavior of behaviors)
          if (behavior.prepare) message = await behavior.prepare(message)
      if (view.current !== editor || initial.current.disabled) return
      const send = action?.run ?? props.onSubmit
      const withAttachments =
        (!action || action.message) && (hasFiles || attachments.hasPins)
      const result = withAttachments
        ? send?.([message, ...attachments.text].filter(Boolean).join('\n\n'), {
            files: attachments.files,
            references: attachments.references,
          })
        : send?.(message)
      const submitted = result instanceof Promise ? await result : result
      if (submitted === false || view.current !== editor) return
      if (withAttachments) attachments.clear()
      if (editor.state.doc.toString() === text) {
        editor.setState(createState('', props))
        setText('')
        props.onDraftChange?.('')
        select(undefined)
      }
      onClose?.()
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Could not submit this message.'
      )
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  const createState = useCallback(
    (doc: string, p: Props) => {
      extensions.current = p.behaviors.flatMap((b) => b.extensions ?? [])
      return EditorState.create({
        doc,
        extensions: [
          EditorView.lineWrapping,
          history(),
          EditorView.domEventHandlers({
            keydown: (event) => handle.current(event),
          }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          compartment.of(options(p)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              setText(update.state.doc.toString())
              initial.current.onDraftChange?.(update.state.doc.toString())
              select(undefined)
              setError('')
            }
          }),
        ],
      })
    },
    [compartment]
  )
  useLayoutEffect(() => {
    const p = initial.current
    const editor = new EditorView({
      parent: root.current!,
      state: createState(p.initialText ?? '', p),
    })
    view.current = editor
    if (p.autoFocus) editor.focus()
    return () => {
      view.current = undefined
      editor.destroy()
    }
  }, [createState])
  useLayoutEffect(() => {
    const editor = view.current
    if (!editor) return
    const next = behaviors.flatMap((b) => b.extensions ?? [])
    if (
      next.length !== extensions.current.length ||
      next.some((ext, i) => ext !== extensions.current[i]) ||
      initial.current.disabled !== disabled ||
      initial.current.placeholder !== props.placeholder
    ) {
      editor.dispatch({ effects: compartment.reconfigure(options(props)) })
      extensions.current = next
    }
    initial.current = props
    const dom = editor.contentDOM
    dom.setAttribute('aria-label', label)
    dom.setAttribute('role', 'textbox')
    dom.setAttribute('aria-multiline', 'true')
    if (testId) dom.dataset.testid = testId
    if (active) {
      dom.setAttribute('aria-controls', list)
      dom.setAttribute('aria-activedescendant', list + '-' + index)
      if (selected !== undefined)
        document
          .getElementById(list + '-' + index)
          ?.scrollIntoView?.({ block: 'nearest' })
    } else {
      dom.removeAttribute('aria-controls')
      dom.removeAttribute('aria-activedescendant')
    }
    handle.current = (event) => {
      if (event.isComposing || event.keyCode === 229)
        return event.key === 'Enter'
      if (event.defaultPrevented) return false
      if (
        onClose &&
        (event.key === 'Escape' ||
          ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'))
      ) {
        event.stopPropagation()
        onClose()
        return true
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return false
      if (event.key === 'Enter') {
        if (!event.repeat) void execute(active)
        return true
      }
      if (!actions.some((a) => !a.disabled)) return false
      if (
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        (selected !== undefined && ['End', 'Home'].includes(event.key))
      ) {
        const down = event.key === 'ArrowDown' || event.key === 'Home'
        let pos =
          event.key === 'End'
            ? actions.length
            : event.key === 'Home'
              ? -1
              : (selected ?? (down ? -1 : actions.length))
        do {
          pos = (pos + actions.length + (down ? 1 : -1)) % actions.length
        } while (actions[pos].disabled)
        select(actions[pos].id)
        return true
      }
      return false
    }
  })
  return (
    <div className={styles.composer} aria-busy={pending || attachments.loading}>
      <div
        className={styles.pill}
        onPasteCapture={props.onPasteCapture}
        {...attachments.events}
      >
        {attachments.chips}
        <div className={styles.row}>
          {attachments.menu}
          <div className={styles.editor} ref={root} />
          {props.controls?.map(({ id, Component }) => (
            <Component
              key={id}
              surface={surface}
              disabled={!!disabled || pending || dictating}
            />
          ))}
          <ComposerDictation
            preference={props.dictation}
            disabled={!!disabled || pending}
            onActiveChange={setDictating}
            onTranscript={(value) => {
              const editor = view.current
              if (!editor) return
              const { from, to } = editor.state.selection.main
              const space =
                from > 0 && !/\s/.test(editor.state.sliceDoc(from - 1, from))
                  ? ' '
                  : ''
              insert(from, to, space + value)
            }}
          />
          {!props.hideSend && (
            <button
              type="button"
              className={styles.send}
              disabled={
                attachments.loading ||
                dictating ||
                disabled ||
                pending ||
                (!active && (menu !== undefined || !props.onSubmit))
              }
              aria-label={active?.label ?? props.sendLabel ?? 'Send'}
              data-testid={props.sendId}
              onClick={() => void execute(active)}
            >
              <svg
                aria-hidden
                width="18"
                height="18"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M10 16V4m-5 5 5-5 5 5" />
              </svg>
            </button>
          )}
        </div>
      </div>
      {actions.length > 0 ? (
        <div
          className={styles.results}
          id={list}
          role="listbox"
          aria-label="Suggestions"
        >
          {actions.map((a, i) => (
            <div
              className={styles.option}
              id={list + '-' + i}
              key={a.id}
              role="option"
              aria-selected={index === i}
              aria-disabled={!!a.disabled}
              data-testid={a.testId}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => {
                if (!a.disabled && !a.explicit) select(a.id)
              }}
              onClick={() => void execute(a)}
            >
              <span>{a.label}</span>
              {a.description && <small>{a.description}</small>}
            </div>
          ))}
        </div>
      ) : (
        surface === 'palette' && <p className="px-3 text-2">No results found</p>
      )}
      {error && (
        <p className="px-2 text-sm" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
