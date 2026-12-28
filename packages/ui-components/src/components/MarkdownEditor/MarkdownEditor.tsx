import {
  type Command,
  Extension,
  markInputRule,
  markPasteRule,
} from '@tiptap/core'
import { Link } from '@tiptap/extension-link'
import { Markdown, MarkdownManager } from '@tiptap/markdown'
import { EditorContent, useEditor } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import './MarkdownEditor.css'

export type MarkdownEditorFeature =
  | 'bold'
  | 'italic'
  | 'link'
  | 'bulletList'
  | 'orderedList'
  | 'undoRedo'

export type MarkdownEditorNormalizeLinkHref = (
  value: string | undefined
) => string | null

export type MarkdownEditorActionName =
  | 'toggleBold'
  | 'toggleItalic'
  | 'setLink'
  | 'toggleBulletList'
  | 'toggleOrderedList'
  | 'undo'
  | 'redo'

export type MarkdownEditorActions = {
  [ActionName in MarkdownEditorActionName]: () => boolean
}

export interface MarkdownEditorProps {
  id: string
  value: string
  onChange: (value: string) => void
  ariaLabel?: string
  className?: string
  describedBy?: string
  editorClassName?: string
  features?: readonly MarkdownEditorFeature[]
  invalid?: boolean
  labelledBy?: string
  normalizeLinkHref?: MarkdownEditorNormalizeLinkHref
  onActionsChange?: (actions: MarkdownEditorActions | null) => void
  onFocusChange?: (isFocused: boolean) => void
  placeholder?: string
  promptForLink?: (currentHref: string) => string | null
  required?: boolean
  suppressDefaultKeyboardShortcuts?: boolean
  testId?: string
}

export const defaultMarkdownEditorFeatures = [
  'bold',
  'italic',
  'link',
  'bulletList',
  'orderedList',
  'undoRedo',
] as const satisfies readonly MarkdownEditorFeature[]

const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])
const MARKDOWN_LINK = /(?<![!\\])\[([^[\]\n]+)\]\(([^()\s]+)\)/g
const MARKDOWN_LINK_INPUT = new RegExp(`${MARKDOWN_LINK.source}$`)
const MARKDOWN_OPTIONS = {
  markedOptions: {
    breaks: true,
    gfm: true,
  },
}
const MarkdownEditorShortcutSuppressor = Extension.create({
  name: 'markdownEditorShortcutSuppressor',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      'Mod-b': () => true,
      'Mod-B': () => true,
      'Mod-i': () => true,
      'Mod-I': () => true,
      'Mod-Shift-8': () => true,
      'Mod-Shift-7': () => true,
      'Mod-z': () => true,
      'Mod-я': () => true,
      'Shift-Mod-z': () => true,
      'Mod-y': () => true,
      'Shift-Mod-я': () => true,
    }
  },
})

const splitSelectedSoftLines: Command = ({ tr, commands }) => {
  const { from, to, empty } = tr.selection
  if (empty) return true

  const breaks: number[] = []
  tr.doc.nodesBetween(from, to, (paragraph, pos, parent) => {
    if (parent !== tr.doc || paragraph.type.name !== 'paragraph') return false

    let before: number | undefined
    let after: number | undefined
    paragraph.forEach((child, offset) => {
      if (child.type.name !== 'hardBreak') return
      const position = pos + 1 + offset
      if (position < from) before = position
      else if (position < to) breaks.push(position)
      else after ??= position
    })
    if (before !== undefined) breaks.push(before)
    if (after !== undefined) breaks.push(after)
    return false
  })

  if (breaks.length === 0) return true

  // Replace line breaks at and within the selection so the list command
  // receives paragraph boundaries without changing surrounding soft lines.
  const firstStep = tr.steps.length
  breaks.sort((a, b) => b - a)
  for (const position of breaks) {
    tr.delete(position, position + 1).split(position)
  }

  const mapping = tr.mapping.slice(firstStep)
  return commands.setTextSelection({
    from: mapping.map(from, 1),
    to: mapping.map(to, -1),
  })
}

export function MarkdownEditor({
  id,
  value,
  onChange,
  ariaLabel = 'Markdown editor',
  className = '',
  describedBy,
  editorClassName = '',
  features = defaultMarkdownEditorFeatures,
  invalid = false,
  labelledBy,
  normalizeLinkHref = defaultNormalizeMarkdownLinkHref,
  onActionsChange,
  onFocusChange,
  placeholder = '',
  promptForLink,
  required = false,
  suppressDefaultKeyboardShortcuts = false,
  testId = 'markdown-editor',
}: MarkdownEditorProps) {
  const featureKey = useMemo(() => [...features].sort().join('|'), [features])
  const normalizedFeatures = useMemo(
    () => [...new Set(features)] as MarkdownEditorFeature[],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- featureKey intentionally keys by feature content, not array identity.
    [featureKey]
  )
  const enabledFeatures = useMemo(
    () => new Set(normalizedFeatures),
    [normalizedFeatures]
  )
  const hasLists =
    enabledFeatures.has('bulletList') || enabledFeatures.has('orderedList')
  const hasLink = enabledFeatures.has('link')
  const hasUndoRedo = enabledFeatures.has('undoRedo')

  const editorAttributes = useMemo(
    () => ({
      ...(labelledBy
        ? { 'aria-labelledby': labelledBy }
        : { 'aria-label': ariaLabel }),
      ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      'aria-invalid': invalid ? 'true' : 'false',
      'aria-multiline': 'true',
      'aria-required': required ? 'true' : 'false',
      'data-testid': testId,
      id,
      role: 'textbox',
    }),
    [ariaLabel, describedBy, id, invalid, labelledBy, required, testId]
  )

  const extensions = useMemo(
    () => [
      ...createMarkdownEditorBaseExtensions({
        features: normalizedFeatures,
        normalizeLinkHref,
        suppressDefaultKeyboardShortcuts,
      }),
      Markdown.configure(MARKDOWN_OPTIONS),
    ],
    [normalizedFeatures, normalizeLinkHref, suppressDefaultKeyboardShortcuts]
  )

  const editor = useEditor(
    {
      content: value,
      contentType: 'markdown',
      editorProps: {
        attributes: editorAttributes,
        handleDOMEvents: {
          focus: () => {
            onFocusChange?.(true)
            return false
          },
          blur: () => {
            onFocusChange?.(false)
            return false
          },
        },
      },
      extensions,
      immediatelyRender: true,
      onUpdate: ({ editor }) => {
        const nextValue = getMarkdownOrNull(editor)
        if (nextValue !== null) {
          onChange(nextValue)
        }
      },
      shouldRerenderOnTransaction: true,
    },
    [extensions]
  )

  useEffect(() => {
    if (!editor || editor.isDestroyed) {
      return
    }

    const currentMarkdown = editor.getMarkdown()
    if (currentMarkdown === value) {
      return
    }

    editor.commands.setContent(value, {
      contentType: 'markdown',
      emitUpdate: false,
    })
  }, [editor, value])

  const toggleBold = useCallback(() => {
    if (!editor || !enabledFeatures.has('bold')) {
      return false
    }

    return editor.chain().focus().toggleBold().run()
  }, [editor, enabledFeatures])

  const toggleItalic = useCallback(() => {
    if (!editor || !enabledFeatures.has('italic')) {
      return false
    }

    return editor.chain().focus().toggleItalic().run()
  }, [editor, enabledFeatures])

  // Electron doesn't implement window.prompt.
  const showLinkDialog =
    hasLink &&
    !promptForLink &&
    /Electron\//i.test(globalThis.navigator?.userAgent)
  const linkDialog = useRef<HTMLDialogElement>(null)
  const linkInput = useRef<HTMLInputElement>(null)
  const [invalidLink, setInvalidLink] = useState(false)

  const applyLink = useCallback(
    (rawHref: string) => {
      if (!editor) return false

      if (!rawHref.trim()) {
        editor.chain().focus().extendMarkRange('link').unsetLink().run()
        return true
      }

      const safeHref = normalizeLinkHref(rawHref)
      if (!safeHref) {
        return false
      }

      if (editor.state.selection.empty && !editor.isActive('link')) {
        editor
          .chain()
          .focus()
          .insertContent(`[${safeHref}](${safeHref})`, {
            contentType: 'markdown',
          })
          .run()
        return true
      }

      editor
        .chain()
        .focus()
        .extendMarkRange('link')
        .setLink({ href: safeHref })
        .run()
      return true
    },
    [editor, normalizeLinkHref]
  )

  const setLink = useCallback(() => {
    if (!editor || !hasLink) return false

    const { href } = editor.getAttributes('link')
    const currentHref = typeof href === 'string' ? href : ''
    if (linkDialog.current && linkInput.current) {
      setInvalidLink(false)
      linkInput.current.value = currentHref
      linkDialog.current.showModal()
      linkInput.current.focus()
      linkInput.current.select()
      return true
    }

    const rawHref = promptForLink
      ? promptForLink(currentHref)
      : window.prompt('Link URL', currentHref)
    if (rawHref !== null) applyLink(rawHref)
    return true
  }, [editor, hasLink, promptForLink, applyLink])

  function submitLink() {
    const input = linkInput.current
    if (!input) return
    if (applyLink(input.value)) {
      linkDialog.current?.close()
    } else {
      setInvalidLink(true)
      input.focus()
    }
  }

  const toggleBulletList = useCallback(() => {
    if (!editor || !enabledFeatures.has('bulletList')) {
      return false
    }

    return editor
      .chain()
      .focus()
      .command(splitSelectedSoftLines)
      .toggleBulletList()
      .run()
  }, [editor, enabledFeatures])

  const toggleOrderedList = useCallback(() => {
    if (!editor || !enabledFeatures.has('orderedList')) {
      return false
    }

    return editor
      .chain()
      .focus()
      .command(splitSelectedSoftLines)
      .toggleOrderedList()
      .run()
  }, [editor, enabledFeatures])

  const undo = useCallback(() => {
    if (!editor || !hasUndoRedo || !editor.can().undo()) {
      return false
    }

    return editor.chain().focus().undo().run()
  }, [editor, hasUndoRedo])

  const redo = useCallback(() => {
    if (!editor || !hasUndoRedo || !editor.can().redo()) {
      return false
    }

    return editor.chain().focus().redo().run()
  }, [editor, hasUndoRedo])

  const actions = useMemo<MarkdownEditorActions>(
    () => ({
      toggleBold,
      toggleItalic,
      setLink,
      toggleBulletList,
      toggleOrderedList,
      undo,
      redo,
    }),
    [
      toggleBold,
      toggleItalic,
      setLink,
      toggleBulletList,
      toggleOrderedList,
      undo,
      redo,
    ]
  )

  useEffect(() => {
    onActionsChange?.(actions)
    return () => {
      onActionsChange?.(null)
    }
  }, [actions, onActionsChange])

  return (
    <div
      className={`overflow-hidden rounded border bg-chalkboard-10/90 text-sm text-chalkboard-100 focus-within:outline focus-within:outline-2 focus-within:outline-appForeground dark:bg-chalkboard-90/80 dark:text-chalkboard-10 ${
        invalid
          ? 'border-destroy-60'
          : 'border-chalkboard-20/80 dark:border-chalkboard-80/70'
      } ${className}`}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-chalkboard-20/80 bg-chalkboard-10/70 p-1 dark:border-chalkboard-80/70 dark:bg-chalkboard-100/30">
        {enabledFeatures.has('bold') && (
          <EditorToolbarButton
            label="Bold"
            pressed={editor?.isActive('bold') ?? false}
            disabled={!editor}
            onClick={toggleBold}
          >
            <BoldIcon />
          </EditorToolbarButton>
        )}
        {enabledFeatures.has('italic') && (
          <EditorToolbarButton
            label="Italic"
            pressed={editor?.isActive('italic') ?? false}
            disabled={!editor}
            onClick={toggleItalic}
          >
            <ItalicIcon />
          </EditorToolbarButton>
        )}
        {hasLink && (
          <EditorToolbarButton
            label="Link"
            pressed={editor?.isActive('link') ?? false}
            disabled={!editor}
            onClick={setLink}
          >
            <LinkIcon />
          </EditorToolbarButton>
        )}
        {hasLists && (
          <div className="mx-1 h-5 w-px bg-chalkboard-20 dark:bg-chalkboard-80" />
        )}
        {enabledFeatures.has('bulletList') && (
          <EditorToolbarButton
            label="Bulleted list"
            pressed={editor?.isActive('bulletList') ?? false}
            disabled={!editor}
            onClick={toggleBulletList}
          >
            <ListIcon ordered={false} />
          </EditorToolbarButton>
        )}
        {enabledFeatures.has('orderedList') && (
          <EditorToolbarButton
            label="Numbered list"
            pressed={editor?.isActive('orderedList') ?? false}
            disabled={!editor}
            onClick={toggleOrderedList}
          >
            <ListIcon ordered={true} />
          </EditorToolbarButton>
        )}
        {hasUndoRedo && (
          <div className="mx-1 h-5 w-px bg-chalkboard-20 dark:bg-chalkboard-80" />
        )}
        {hasUndoRedo && (
          <EditorToolbarButton
            label="Undo"
            disabled={!editor?.can().undo()}
            onClick={undo}
          >
            <UndoIcon />
          </EditorToolbarButton>
        )}
        {hasUndoRedo && (
          <EditorToolbarButton
            label="Redo"
            disabled={!editor?.can().redo()}
            onClick={redo}
          >
            <RedoIcon />
          </EditorToolbarButton>
        )}
      </div>
      {showLinkDialog && (
        <dialog
          ref={linkDialog}
          aria-label="Edit link"
          className="m-auto w-96 max-w-[90vw] rounded-xl border b-4 bg-default p-4 text-sm text-default shadow-lg backdrop:bg-black/25"
          onClose={() => editor?.commands.focus()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') event.stopPropagation()
          }}
        >
          <label className="block font-medium">
            Link URL
            <input
              ref={linkInput}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalidLink}
              className="mt-2 block w-full rounded border b-4 bg-2 px-2 py-1.5 font-normal focus:outline-primary"
              onChange={() => setInvalidLink(false)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.stopPropagation()
                  submitLink()
                }
              }}
            />
          </label>
          {invalidLink && <p role="alert">Enter a valid link URL.</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              className="rounded border b-4 px-3 py-1.5 focus-visible:outline-primary"
              onClick={() => linkDialog.current?.close()}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded bg-5 px-3 py-1.5 text-5 hover:bg-5/90 focus-visible:outline-primary"
              onClick={submitLink}
            >
              Apply
            </button>
          </div>
        </dialog>
      )}
      <div className="relative">
        {editor?.isEmpty && placeholder && (
          <div className="pointer-events-none absolute left-2.5 top-2 text-sm text-chalkboard-60 dark:text-chalkboard-40">
            {placeholder}
          </div>
        )}
        <EditorContent
          editor={editor}
          className={`markdown-editor ${editorClassName}`}
        />
      </div>
    </div>
  )
}

export function normalizeMarkdownEditorValue(
  value: string,
  {
    features = defaultMarkdownEditorFeatures,
    normalizeLinkHref = defaultNormalizeMarkdownLinkHref,
  }: {
    features?: readonly MarkdownEditorFeature[]
    normalizeLinkHref?: MarkdownEditorNormalizeLinkHref
  } = {}
) {
  const manager = new MarkdownManager({
    ...MARKDOWN_OPTIONS,
    extensions: createMarkdownEditorBaseExtensions({
      features,
      normalizeLinkHref,
    }),
  })

  return serializeMarkdownOrFallback(
    () => manager.serialize(manager.parse(value)),
    value
  )
}

function getMarkdownOrNull(editor: { getMarkdown: () => string }) {
  return serializeMarkdownOrFallback(() => editor.getMarkdown(), null)
}

function serializeMarkdownOrFallback<T>(serialize: () => string, fallback: T) {
  try {
    return serialize()
  } catch {
    // Tiptap's markdown serializer can throw for transient editor states, such
    // as the empty ordered-list item created while typing `1. `.
    return fallback
  }
}

function createMarkdownEditorBaseExtensions({
  features,
  normalizeLinkHref,
  suppressDefaultKeyboardShortcuts = false,
}: {
  features: readonly MarkdownEditorFeature[]
  normalizeLinkHref: MarkdownEditorNormalizeLinkHref
  suppressDefaultKeyboardShortcuts?: boolean
}) {
  const enabledFeatures = new Set(features)
  const hasLists =
    enabledFeatures.has('bulletList') || enabledFeatures.has('orderedList')
  const hasLink = enabledFeatures.has('link')
  const hasUndoRedo = enabledFeatures.has('undoRedo')

  return [
    StarterKit.configure({
      blockquote: false,
      bold: enabledFeatures.has('bold') ? undefined : false,
      bulletList: enabledFeatures.has('bulletList') ? undefined : false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      italic: enabledFeatures.has('italic') ? undefined : false,
      link: false,
      listItem: hasLists ? undefined : false,
      listKeymap: hasLists ? undefined : false,
      orderedList: enabledFeatures.has('orderedList') ? undefined : false,
      strike: false,
      underline: false,
      undoRedo: hasUndoRedo ? undefined : false,
    }),
    ...(suppressDefaultKeyboardShortcuts
      ? [MarkdownEditorShortcutSuppressor]
      : []),
    ...(hasLink
      ? [
          createSafeLinkExtension(normalizeLinkHref).configure({
            autolink: true,
            defaultProtocol: 'https',
            HTMLAttributes: {
              target: '_blank',
              rel: 'noopener noreferrer nofollow',
              class: null,
            },
            isAllowedUri: (url) => normalizeLinkHref(url) !== null,
            linkOnPaste: false,
            openOnClick: false,
          }),
        ]
      : []),
  ]
}

function createSafeLinkExtension(
  normalizeLinkHref: MarkdownEditorNormalizeLinkHref
) {
  function matchLink(match: RegExpExecArray) {
    const [text, label, destination] = match
    const href = normalizeLinkHref(destination)
    if (!href) {
      return null
    }
    return { index: match.index, text, replaceWith: label, data: { href } }
  }

  return Link.extend({
    addInputRules() {
      return [
        markInputRule({
          type: this.type,
          find: (text) => {
            const match = MARKDOWN_LINK_INPUT.exec(text)
            return match && matchLink(match)
          },
          getAttributes: (match) => match.data ?? {},
        }),
      ]
    },
    addPasteRules() {
      return [
        // Run autolink first so [zoo.dev](example.com) keeps its explicit destination.
        ...(this.parent?.() ?? []),
        markPasteRule({
          type: this.type,
          find: (text) =>
            Array.from(text.matchAll(MARKDOWN_LINK)).flatMap(
              (match) => matchLink(match) ?? []
            ),
          getAttributes: (match) => match.data ?? {},
        }),
      ]
    },
    parseMarkdown: (token, helpers) => {
      const href = getMarkdownTokenString(token, 'href')
      const safeHref = normalizeLinkHref(href)
      const content = helpers.parseInline(token.tokens || [])

      if (!safeHref) {
        return content
      }

      return helpers.applyMark('link', content, {
        href: safeHref,
        title: getMarkdownTokenString(token, 'title') || null,
      })
    },
  })
}

function EditorToolbarButton({
  label,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`m-0 flex h-7 w-7 items-center justify-center rounded border px-0 text-xs leading-none focus-visible:outline-appForeground disabled:opacity-50 ${
        pressed
          ? 'border-chalkboard-50 bg-chalkboard-20 text-chalkboard-100 dark:border-transparent dark:bg-chalkboard-70 dark:text-chalkboard-10'
          : 'border-transparent bg-transparent text-chalkboard-70 hover:border-chalkboard-20 hover:bg-chalkboard-20/60 hover:text-chalkboard-100 dark:border-transparent dark:text-chalkboard-30 dark:hover:border-transparent dark:hover:bg-chalkboard-80/70 dark:hover:text-chalkboard-10'
      }`}
    >
      {children}
    </button>
  )
}

function BoldIcon() {
  return (
    <ToolbarIcon>
      <ToolbarIconPath d="M6 4h8a4 4 0 0 1 0 8H6z" />
      <ToolbarIconPath d="M6 12h9a4 4 0 0 1 0 8H6z" />
    </ToolbarIcon>
  )
}

function ItalicIcon() {
  return (
    <ToolbarIcon>
      <ToolbarIconPath d="M19 4h-9" />
      <ToolbarIconPath d="M14 20H5" />
      <ToolbarIconPath d="M15 4 9 20" />
    </ToolbarIcon>
  )
}

function LinkIcon() {
  return (
    <ToolbarIcon>
      <ToolbarIconPath d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 4.93" />
      <ToolbarIconPath d="M14 11a5 5 0 0 0-7.07 0L4.81 13.12a5 5 0 0 0 7.07 7.07L13 19.07" />
    </ToolbarIcon>
  )
}

function UndoIcon() {
  return (
    <ToolbarIcon>
      <ToolbarIconPath d="M9 14 4 9l5-5" />
      <ToolbarIconPath d="M4 9h10a6 6 0 0 1 0 12h-1" />
    </ToolbarIcon>
  )
}

function RedoIcon() {
  return (
    <ToolbarIcon>
      <ToolbarIconPath d="m15 14 5-5-5-5" />
      <ToolbarIconPath d="M20 9H10a6 6 0 0 0 0 12h1" />
    </ToolbarIcon>
  )
}

function ListIcon({ ordered }: { ordered: boolean }) {
  if (ordered) {
    return (
      <ToolbarIcon>
        <ToolbarIconPath d="M10 6h11" />
        <ToolbarIconPath d="M10 12h11" />
        <ToolbarIconPath d="M10 18h11" />
        <ToolbarIconPath d="M4 6h1v4" />
        <ToolbarIconPath d="M4 10h2" />
        <ToolbarIconPath d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" />
      </ToolbarIcon>
    )
  }

  return (
    <ToolbarIcon>
      <ToolbarIconPath d="M8 6h13" />
      <ToolbarIconPath d="M8 12h13" />
      <ToolbarIconPath d="M8 18h13" />
      <ToolbarIconPath d="M3 6h.01" strokeWidth={3} />
      <ToolbarIconPath d="M3 12h.01" strokeWidth={3} />
      <ToolbarIconPath d="M3 18h.01" strokeWidth={3} />
    </ToolbarIcon>
  )
}

function ToolbarIcon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24">
      {children}
    </svg>
  )
}

function ToolbarIconPath({
  d,
  strokeWidth = 2,
}: {
  d: string
  strokeWidth?: number
}) {
  return (
    <path
      d={d}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
    />
  )
}

export function defaultNormalizeMarkdownLinkHref(value: string | undefined) {
  const trimmedValue = value?.trim()
  if (!trimmedValue) {
    return null
  }

  const href = hasUrlScheme(trimmedValue)
    ? trimmedValue
    : `https://${trimmedValue}`

  try {
    const url = new URL(href)
    if (!SAFE_LINK_PROTOCOLS.has(url.protocol)) {
      return null
    }

    return url.href
  } catch {
    return null
  }
}

function hasUrlScheme(value: string) {
  return /^[a-z][a-z0-9+.-]*:/i.test(value)
}

function getMarkdownTokenString(
  token: { [key: string]: unknown },
  key: string
) {
  const value = token[key]
  return typeof value === 'string' ? value : undefined
}
