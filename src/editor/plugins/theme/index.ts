import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Annotation, Compartment, StateEffect } from '@codemirror/state'
import { tags } from '@lezer/highlight'
import { SKETCH_SELECTION_RGB_STR } from '@src/lib/constants'
import { EditorView } from 'codemirror'

type Mode = 'light' | 'dark'

// CodeMirror keeps highlight classes on open buffers. Resolve the palette in
// CSS so even a change between two dark themes repaints existing tokens.
const defaults = {
  light: {
    green: 'oklch(from var(--primary) calc(l - 0.1) calc(c) calc(h - 90))',
    orange:
      'oklch(from var(--primary) calc(l + 0.05) calc(c + .1) calc(h - 180))',
    primary: 'var(--primary)',
    definition: 'oklch(from var(--primary) calc(l + 0.05) c h / .1)',
    text: 'var(--chalkboard-100)',
    faded: 'var(--chalkboard-70)',
    atom: 'inherit',
  },
  dark: {
    green: 'oklch(from var(--primary) calc(l + 0.1) c calc(h - 90))',
    orange:
      'oklch(from var(--primary) calc(l + 0.25) calc(c + .1) calc(h - 180))',
    primary: 'oklch(from var(--primary) calc(l + 0.15) c h)',
    definition: 'oklch(from var(--primary) calc(l + 0.25) c h / .2)',
    text: 'var(--chalkboard-20)',
    faded: 'var(--chalkboard-30)',
    atom: 'var(--chalkboard-40)',
  },
}

function kclHighlight(themeType: Mode) {
  const fallback = defaults[themeType]
  const punctuation = `var(--theme-text, ${fallback.faded})`
  return syntaxHighlighting(
    HighlightStyle.define(
      [
        {
          tag: [tags.keyword, tags.annotation],
          color: `var(--theme-keyword, ${fallback.orange})`,
        },
        {
          tag: tags.number,
          color: `var(--theme-number, ${fallback.green})`,
          fontWeight: 'normal',
        },
        {
          tag: [tags.string, tags.tagName],
          color: `var(--theme-string, ${fallback.green})`,
          fontWeight: 'normal',
        },
        {
          tag: [tags.attributeName, tags.definition(tags.propertyName)],
          color:
            'var(--theme-accent, oklch(from var(--primary) calc(l + 0.05) c calc(h + 90)))',
          fontWeight: 'normal',
        },
        {
          tag: [tags.function(tags.variableName), tags.function(tags.name)],
          color: `var(--theme-function, ${fallback.text})`,
        },
        {
          tag: tags.definitionKeyword,
          backgroundColor: `var(--theme-highlight, ${fallback.definition})`,
          color: `var(--theme-keyword, ${fallback.primary})`,
          borderRadius: '2px',
        },
        {
          tag: tags.variableName,
          color: `var(--theme-variable, ${fallback.primary})`,
        },
        {
          tag: tags.comment,
          color: `var(--theme-comment, ${fallback.faded})`,
          fontStyle: 'italic',
        },
        {
          tag: tags.definition(tags.variableName),
          color: `var(--theme-variable, ${fallback.faded})`,
          fontWeight: 'bold',
        },
        { tag: tags.atom, color: `var(--theme-number, ${fallback.atom})` },
        { tag: tags.controlOperator, color: punctuation },
        {
          tag: [tags.paren, tags.brace, tags.bracket],
          color: punctuation,
          fontWeight: 'bold',
        },
      ],
      { themeType }
    )
  )
}

function visualTheme(dark: boolean) {
  return EditorView.theme(
    {
      '&': {
        backgroundColor: dark ? 'transparent' : '#fff',
      },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: `var(--theme-selection, rgb(${SKETCH_SELECTION_RGB_STR}, 0.5))`,
        },
    },
    { dark }
  )
}

/** Keep the visual theme free of a KCL highlighter, which would suppress Markdown highlighting. */
export const editorVisualTheme = {
  light: visualTheme(false),
  dark: visualTheme(true),
}

const lightKcl = kclHighlight('light')
const darkKcl = kclHighlight('dark')

/** Theme-gated KCL palettes for editors whose visual theme is managed separately. */
export const editorKclHighlight = [lightKcl, darkKcl]

export const editorTheme = {
  light: [editorVisualTheme.light, lightKcl],
  dark: [editorVisualTheme.dark, darkKcl],
}

function markdownHighlight(themeType: Mode) {
  const fallback = defaults[themeType]
  const accent = `var(--theme-accent, ${fallback.primary})`
  const text = `var(--theme-text, ${fallback.text})`
  const muted = `var(--theme-muted, ${fallback.faded})`
  return syntaxHighlighting(
    HighlightStyle.define(
      [
        { tag: tags.heading, color: accent, fontWeight: 'bold' },
        { tag: tags.strong, color: text, fontWeight: 'bold' },
        { tag: tags.emphasis, color: text, fontStyle: 'italic' },
        { tag: tags.strikethrough, textDecoration: 'line-through' },
        { tag: tags.link, color: accent, textDecoration: 'underline' },
        { tag: tags.url, color: accent },
        {
          tag: tags.monospace,
          color: `var(--theme-string, ${fallback.green})`,
        },
        { tag: tags.list, color: `var(--theme-keyword, ${fallback.orange})` },
        { tag: tags.quote, color: muted, fontStyle: 'italic' },
        { tag: tags.contentSeparator, color: muted, fontWeight: 'bold' },
        { tag: [tags.processingInstruction, tags.labelName], color: muted },
        {
          tag: tags.comment,
          color: `var(--theme-comment, ${fallback.faded})`,
          fontStyle: 'italic',
        },
      ],
      { themeType }
    )
  )
}

export const editorMarkdownHighlight = {
  light: markdownHighlight('light'),
  dark: markdownHighlight('dark'),
}
/** Compartment to allow us to reconfigure CodeMirror's theme dynamically outside of React */
export const themeCompartment = new Compartment()

/** Annotation to flag CodeMirror transactions as coming from an app settings update */
export const settingsUpdateAnnotation = Annotation.define<null>()

/** StateEffect to dispatch to CodeMirror when the app theme setting changes */
export const appSettingsThemeEffect = StateEffect.define<'light' | 'dark'>()
/** StateEffect to dispatch to CodeMirror when the app blinkingCursor setting changes */
export const appSettingsBlinkingCursorEffect = StateEffect.define<boolean>()
