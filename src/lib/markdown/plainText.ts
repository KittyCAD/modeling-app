import type { MarkedOptions } from '@ts-stack/markdown'
import { Marked, escape, unescape } from '@ts-stack/markdown'

export const MARKED_OPTIONS: MarkedOptions = {
  gfm: true,
  breaks: true,
  smartLists: true,
  sanitize: true,
  unescape,
  escape,
}

export function markdownToPlainText(markdown: string): string {
  const template = document.createElement('template')
  template.innerHTML = Marked.parse(markdown, MARKED_OPTIONS)
  for (const br of template.content.querySelectorAll('br')) br.replaceWith(' ')
  return template.content.textContent?.trim() ?? ''
}
