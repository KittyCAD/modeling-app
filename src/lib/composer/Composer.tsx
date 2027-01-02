import { preferredShortcut } from '@src/lib/composer/shortcuts'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { SemanticSearch } from '@src/lib/semanticSearch/registry/contract'
import { useSuggestedReference } from '@src/lib/composer/useSuggestions'
import { observeResize } from '@src/lib/observeResize'
import { useComposerCard } from '@src/lib/composer/useComposerCard'
import { autoUpdate } from '@floating-ui/dom'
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
  ComposerDestination,
  ComposerShortcut,
  ComposerInput,
  ComposerAttachmentSource,
  ComposerBehavior,
  Surface,
} from '@src/lib/composer/registry/contract'
import { useAttachments, useFileDraft } from '@src/lib/composer/attachments'
import styles from './Composer.module.css'

export interface Props {
  mode?: (
    clearDraft: () => void,
    collapse: (done: () => void) => void
  ) => ReactNode
  dictation?: DictationPreference
  search?: SemanticSearch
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
  editorRef?: React.RefObject<HTMLElement | null>
  draftText?: string
  onSubmit?: ComposerAction['run']
  shortcuts?: readonly ComposerShortcut[]
  destination?: ComposerDestination
  attachmentContext?: () => EditorAreaGroup | undefined
  attachmentSources?: readonly ComposerAttachmentSource[]
  fileDraft?: ReturnType<typeof useFileDraft>
  preview?: (file: File, pasted: boolean) => ReactNode
  controls?: readonly ComposerControl[]
  sendId?: string
  stop?: { run: () => void; testId?: string }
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
  const [focused, setFocused] = useState(false)
  const [dismissed, dismiss] = useState(false)
  const sendButton = useRef<HTMLButtonElement>(null)
  const pill = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const list = useId()
  const inlineSpace = useRef<HTMLSpanElement>(null)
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
  const [hidden, hide] = useState(new Map<string, string>())
  const hasFiles = (props.fileDraft ?? localDraft).items.length > 0
  const shortcuts =
    !text &&
    !props.stop &&
    !pending &&
    !disabled &&
    !dictating &&
    !props.mode &&
    !hasFiles
      ? (props.shortcuts ?? [])
      : []
  const attachments = useAttachments(
    Array.from(
      new Map(props.attachmentSources?.map((s) => [s.id, s])).values()
    ),
    surface,
    (
      props.attachmentContext ??
      behaviors.find((b) => b.attachmentContext)?.attachmentContext
    )?.(),
    props.fileDraft ?? localDraft,
    !!disabled || pending,
    setError,
    () => view.current?.focus(),
    props.preview ?? behaviors.find((b) => b.preview)?.preview,
    props.destination,
    shortcuts
  )
  const suggestion =
    !attachments.loading &&
    !attachments.hasPins &&
    preferredShortcut(shortcuts, hidden)
  const stop = !text.trim() && !hasFiles ? props.stop : undefined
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
      label: props.sendLabel ?? 'Send message',
      message: true,
      run: props.onSubmit,
    })
  const reference = useSuggestedReference(
    focused &&
      !menu &&
      !disabled &&
      !pending &&
      !dismissed &&
      !dictating &&
      !props.mode
      ? props.search
      : undefined,
    text,
    behaviors
  )
  // An unsolicited reference never takes Enter away from the user's message.
  if (reference)
    actions.push({
      id: 'reference:' + reference,
      label: 'Use ' + reference,
      explicit: true,
      run: () => {
        insert(
          text.length,
          text.length,
          (/\s$/.test(text) ? '' : ' ') + reference + ' '
        )
        return false
      },
    })
  const first = actions.findIndex((a) => !a.disabled && !a.explicit)
  const position = actions.findIndex((a) => a.id === selectedId)
  const selected = position < 0 ? undefined : position
  const index =
    selected !== undefined && actions[selected] && !actions[selected].disabled
      ? selected
      : first
  const inMode = !!props.mode
  const { card, collapse } = useComposerCard(pill, inMode)
  const open =
    !inMode &&
    !dismissed &&
    !dictating &&
    !pending &&
    (actions.length > 0 || surface === 'palette')
  // The attachment menu dismisses suggestions, but the draft still has
  // a send destination. Never execute a hidden command.
  const active = dismissed
    ? actions.find((action) => action.message && !action.disabled)
    : actions[index]
  useLayoutEffect(() => {
    const anchor = pill.current
    const panel = results.current
    if (!open || !anchor || !panel) return
    // A restored draft can render before its workspace joins the document.
    // Wait for the user to focus the field before offering suggestions again.
    if (!panel.isConnected) {
      dismiss(true)
      return
    }
    // A top-layer popover escapes Area clipping without moving the list
    // outside the command dialog's focus boundary.
    panel.showPopover?.()
    const visibility =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(([entry]) => {
            panel.style.visibility = entry.isIntersecting ? 'visible' : 'hidden'
          })
    visibility?.observe(anchor)
    const cleanup = autoUpdate(anchor, panel, () => {
      const rect = anchor.getBoundingClientRect()
      const above = rect.top - 14
      const below = window.innerHeight - rect.bottom - 14
      const up =
        surface === 'conversation'
          ? above >= 180 || above > below
          : below < 180 && above > below
      Object.assign(panel.style, {
        left: rect.left + 'px',
        width: rect.width + 'px',
        top: up ? 'auto' : rect.bottom + 6 + 'px',
        bottom: up ? window.innerHeight - rect.top + 6 + 'px' : 'auto',
        maxHeight: Math.max(0, Math.min(320, up ? above : below)) + 'px',
      })
    })
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.contains(event.target) &&
        !root.current?.contains(event.target) &&
        !sendButton.current?.contains(event.target)
      ) {
        dismiss(true)
        select(undefined)
      }
    }
    // Keep the top-layer results from covering menus opened inside the pill.
    const boundary = surface === 'palette' ? anchor : document
    boundary.addEventListener('pointerdown', outside, true)
    boundary.addEventListener('focusin', outside, true)
    return () => {
      visibility?.disconnect()
      cleanup()
      boundary.removeEventListener('pointerdown', outside, true)
      boundary.removeEventListener('focusin', outside, true)
    }
  }, [open, surface])
  const previousMode = useRef(false)
  useLayoutEffect(() => {
    if (
      previousMode.current &&
      !inMode &&
      document.activeElement === document.body
    )
      view.current?.focus()
    previousMode.current = inMode
  }, [inMode])
  function clearDraft() {
    const editor = view.current
    if (!editor) return
    editor.setState(createState('', props))
    setText('')
    props.onDraftChange?.('')
    select(undefined)
  }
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
      if (
        view.current !== editor ||
        editor.state.doc.toString() !== text ||
        initial.current.disabled
      )
        return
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
        clearDraft()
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
              dismiss(false)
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
    if (p.editorRef) p.editorRef.current = editor.contentDOM
    if (p.autoFocus) editor.focus()
    return () => {
      if (p.editorRef?.current === editor.contentDOM) p.editorRef.current = null
      view.current = undefined
      editor.destroy()
    }
  }, [createState])
  useLayoutEffect(() => {
    const editor = view.current
    const value = props.draftText
    if (!editor || value === undefined || editor.state.doc.toString() === value)
      return
    editor.setState(createState(value, initial.current))
    setText(value)
    select(undefined)
  }, [props.draftText, createState])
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
    if (props.editorRef)
      dom.setAttribute('data-command-scope-preserve-focus', 'true')
    if (open) dom.setAttribute('aria-controls', list)
    else dom.removeAttribute('aria-controls')
    if (active && open) {
      dom.setAttribute('aria-activedescendant', list + '-' + index)
      if (selected !== undefined)
        document
          .getElementById(list + '-' + index)
          ?.scrollIntoView?.({ block: 'nearest' })
    } else {
      dom.removeAttribute('aria-activedescendant')
    }
    handle.current = (event) => {
      if (event.isComposing || event.keyCode === 229)
        return event.key === 'Enter'
      if (event.defaultPrevented) return false
      if (
        onClose &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k'
      ) {
        event.stopPropagation()
        onClose()
        return true
      }
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return false
      if (event.key === 'Escape' && open && !onClose) {
        event.stopPropagation()
        dismiss(true)
        select(undefined)
        return true
      }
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
        dismiss(false)
        const down = event.key === 'ArrowDown' || event.key === 'Home'
        let pos =
          event.key === 'End'
            ? actions.length
            : event.key === 'Home'
              ? -1
              : open && index >= 0
                ? index
                : down
                  ? -1
                  : actions.length
        do {
          pos = (pos + actions.length + (down ? 1 : -1)) % actions.length
        } while (actions[pos].disabled)
        select(actions[pos].id)
        return true
      }
      return false
    }
  })
  const measurePrompt = useCallback(() => {
    const space = inlineSpace.current
    const editor = view.current
    if (!space || !editor) return
    // The middle column stays the same width in both layouts. Comparing the
    // text to that space keeps the wider editor from immediately collapsing.
    const available = space.getBoundingClientRect().width
    const doc = editor.state.doc
    let expanded = doc.lines > 1
    const line = editor.contentDOM.firstElementChild
    if (!expanded && doc.length && line && available) {
      const range = document.createRange()
      range.selectNodeContents(line)
      const bounds = range.getBoundingClientRect()
      expanded =
        bounds.width > available ||
        bounds.height > parseFloat(getComputedStyle(line).lineHeight) + 1
    }
    space.parentElement?.toggleAttribute('data-expanded', expanded)
  }, [])
  useLayoutEffect(() => {
    const space = inlineSpace.current
    const editor = view.current
    if (space && editor)
      return observeResize([space, editor.contentDOM], measurePrompt)
  }, [measurePrompt])
  useLayoutEffect(measurePrompt, [measurePrompt, text])
  return (
    <div
      className={styles.composer}
      data-surface={surface}
      aria-busy={pending || attachments.loading}
      onKeyDownCapture={(event) => {
        // Handle Escape before CodeMirror can consume it to clear a selection.
        // Nested menus and command forms own their own Escape behavior.
        if (
          !onClose ||
          inMode ||
          (event.key !== 'Escape' && event.code !== 'Escape') ||
          event.defaultPrevented ||
          (event.target instanceof Element &&
            event.target.closest(
              '[role="menu"], [aria-haspopup][aria-expanded="true"]'
            )) ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        )
          return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      {suggestion && (
        <div className={`${styles.pin} ${styles.suggestion}`}>
          <button type="button" className="truncate" onClick={suggestion.run}>
            {suggestion.label}
          </button>
          <button
            type="button"
            aria-label={'Dismiss ' + suggestion.label}
            onClick={() => {
              hide(new Map(hidden).set(suggestion.id, suggestion.target))
              view.current?.focus()
            }}
          >
            ×
          </button>
        </div>
      )}
      <div
        ref={pill}
        inert={inMode}
        style={inMode ? { visibility: 'hidden' } : undefined}
        className={styles.pill}
        onPasteCapture={props.onPasteCapture}
        {...attachments.events}
      >
        <div className={styles.row}>
          <div
            className={styles.editor}
            ref={root}
            onFocus={() => {
              setFocused(true)
              dismiss(false)
            }}
            onBlur={() => setFocused(false)}
            onPointerDown={() => dismiss(false)}
          />
          {attachments.menu}
          <span ref={inlineSpace} className={styles.inlineSpace} aria-hidden />
          <div className={styles.actions}>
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
            {!props.hideSend &&
              (stop ? (
                <button
                  type="button"
                  ref={sendButton}
                  className={styles.send}
                  aria-label="Stop response"
                  title="Stop response"
                  data-testid={stop.testId}
                  onClick={stop.run}
                >
                  <svg aria-hidden width="18" height="18" viewBox="0 0 20 20">
                    <rect
                      x="4"
                      y="4"
                      width="12"
                      height="12"
                      rx="2"
                      fill="currentColor"
                    />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  ref={sendButton}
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
              ))}
          </div>
        </div>
        {attachments.chips}
      </div>
      {props.mode && (
        <div
          ref={card}
          popover="manual"
          className={styles.card}
          role="dialog"
          aria-label="Command"
        >
          {props.mode(clearDraft, collapse)}
        </div>
      )}
      {open && (
        <div
          ref={results}
          popover="manual"
          data-html2canvas-ignore=""
          className={styles.results}
          id={list}
          role="listbox"
          aria-label="Suggestions"
        >
          {!actions.length && <p className="px-3 text-2">No results found</p>}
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
              {a.description && a.description.trim() !== a.label.trim() && (
                <small>{a.description}</small>
              )}
            </div>
          ))}
        </div>
      )}
      {error && (
        <p className={styles.notice} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
