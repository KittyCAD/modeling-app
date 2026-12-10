import type { MarkedOptions } from '@ts-stack/markdown'
import { Marked, Renderer, escape, unescape } from '@ts-stack/markdown'

import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'

export const MARKED_OPTIONS: MarkedOptions = {
  gfm: true,
  breaks: true,
  smartLists: true,
  sanitize: true,
  unescape,
  escape,
}

export function renderSafeMarkdown(
  markdown: string,
  {
    allowImages = true,
    projectDocument = false,
    highlight,
  }: {
    allowImages?: boolean | 'project'
    projectDocument?: boolean
    highlight?: MarkedOptions['highlight']
  } = {}
): string {
  const options = { ...MARKED_OPTIONS, highlight }
  return Marked.parse(markdown, {
    ...options,
    renderer: new SafeRenderer(options, allowImages, projectDocument),
  })
}

export function markdownMessageElement(message: string): HTMLElement {
  const element = document.createElement('div')
  element.className = 'parsed-markdown'
  element.innerHTML = renderSafeMarkdown(message)
  attachSafeLinkHandler(element)
  return element
}

/** Command descriptions use plain text, not Markdown formatting or link URLs. */
export function markdownToPlainText(markdown: string): string {
  const template = document.createElement('template')
  template.innerHTML = Marked.parse(markdown, MARKED_OPTIONS)
  return template.content.textContent?.trim() ?? ''
}

/**
 * Main goal of this custom renderer is to prevent links from changing the current location
 * this is specially important for the desktop app.
 */
export class SafeRenderer extends Renderer {
  constructor(
    options: MarkedOptions,
    private readonly allowImages: boolean | 'project' = true,
    private readonly projectDocument = false
  ) {
    super(options)
  }

  image(href: string, title: string, text: string): string {
    const isProjectImage =
      this.projectDocument && !/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(href.trim())
    if (
      !this.allowImages ||
      (this.allowImages === 'project' && !isProjectImage)
    )
      return text
    const image = super.image(href, title, text)
    return isProjectImage
      ? image.replace('<img src=', '<img data-project-image=')
      : image
  }

  heading(text: string, level: number, raw: string): string {
    const marker =
      this.projectDocument &&
      /\s*<span class="([\w -]+)" aria-hidden="true"><\/span>\s*$/.exec(raw)
    if (marker && text.endsWith(escape(marker[0]))) {
      const label = text.slice(0, -escape(marker[0]).length).trimEnd()
      return super.heading(
        `${label}<span class="${marker[1]}" aria-hidden="true"></span>`,
        level,
        raw.slice(0, marker.index).trimEnd()
      )
    }
    return super.heading(text, level, raw)
  }

  link(href: string, title: string, text: string): string {
    if (this.options.sanitize) {
      let prot: string

      try {
        prot = decodeURIComponent(unescape(href))
          .replace(/[^\w:]/g, '')
          .toLowerCase()
      } catch {
        return text
      }

      if (
        prot.startsWith('javascript:') ||
        prot.startsWith('vbscript:') ||
        prot.startsWith('data:')
      ) {
        return text
      }
    }

    let out =
      '<a data-safe-link target="_blank" rel="noopener noreferrer" href="' +
      href +
      '"'

    if (title) {
      out += ' title="' + title + '"'
    }

    out += '>' + text + '</a>'

    return out
  }
}

/*
 * From https://github.com/KittyCAD/modeling-app/issues/9403#issuecomment-3718304883:
 * Intercept clicks, find the nearby data-safe-link anchor, retrieve the href link,
 * and properly fire openExternalBrowserIfDesktop
 */
export function attachSafeLinkHandler(root: HTMLElement) {
  const handleClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (!target) {
      return
    }

    const anchor = target.closest<HTMLAnchorElement>('a[data-safe-link]')
    if (!anchor) {
      return
    }

    openExternalBrowserIfDesktop(anchor.href)(
      e as unknown as React.MouseEvent<HTMLAnchorElement>
    )
  }
  root.addEventListener('click', handleClick)
  return () => root.removeEventListener('click', handleClick)
}
