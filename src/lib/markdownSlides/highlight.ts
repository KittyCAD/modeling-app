import {
  javascriptLanguage,
  jsxLanguage,
  typescriptLanguage,
  tsxLanguage,
} from '@codemirror/lang-javascript'
import { highlightCode, tagHighlighter, tags } from '@lezer/highlight'
import { escape } from '@ts-stack/markdown'

const parsers = new Map([
  ['javascript', javascriptLanguage.parser],
  ['js', javascriptLanguage.parser],
  ['jsx', jsxLanguage.parser],
  ['typescript', typescriptLanguage.parser],
  ['ts', typescriptLanguage.parser],
  ['tsx', tsxLanguage.parser],
])

const colors = tagHighlighter([
  { tag: tags.keyword, class: 'token keyword' },
  { tag: [tags.string, tags.special(tags.string)], class: 'token string' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    class: 'token function',
  },
  { tag: tags.comment, class: 'token comment' },
  { tag: [tags.operator, tags.punctuation], class: 'token punctuation' },
])

export function highlightSlideCode(code: string, language?: string): string {
  const parser = parsers.get(language?.toLowerCase() ?? '')
  if (!parser) return code
  const html: string[] = []
  highlightCode(
    code,
    parser.parse(code),
    colors,
    (part, token) => {
      const text = escape(part, true)
      html.push(token ? `<span class="${token}">${text}</span>` : text)
    },
    () => html.push('\n')
  )
  return html.join('')
}
