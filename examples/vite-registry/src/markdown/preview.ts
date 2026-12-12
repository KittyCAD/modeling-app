import { effect } from '@preact/signals-core'
import type { Editor } from '../editors/contract.ts'
import type { FileResource, RelativePath } from '../file-system/contract.ts'
import { markdownPath } from './paths.ts'
import { renderMarkdown } from './render.ts'

const imageTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
}

export function mountMarkdownPreview(
  article: HTMLElement, notice: HTMLElement, file: FileResource, editor: Editor,
  open: (path: RelativePath) => Promise<void>,
) {
  const urls = new Set<string>()
  let request: AbortController | undefined
  let rendered: string | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timeout)
    request?.abort()
    for (const url of urls) URL.revokeObjectURL(url)
    urls.clear()
  }

  function render(source: string) {
    clear()
    rendered = source
    const scope = new AbortController()
    request = scope
    const { signal } = scope
    article.innerHTML = renderMarkdown(source)
    for (const image of Array.from(article.querySelectorAll<HTMLImageElement>('img[data-project-image]')).slice(0, 12)) {
      const path = markdownPath(file, image.dataset.projectImage ?? '')
      const ext = path?.at(-1)?.split('.').at(-1)?.toLowerCase()
      if (!path || !ext || !Object.hasOwn(imageTypes, ext) || !file.folder) continue
      void file.fs.read([...file.folder.path, ...path], 3 * 1024 * 1024, signal).then((bytes) => {
        if (signal.aborted) return
        const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: imageTypes[ext] }))
        urls.add(url)
        image.src = url
      }).catch(() => {})
    }
  }

  const lifetime = new AbortController()
  article.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('[data-project-link]') : null
    if (!link) return
    event.preventDefault()
    const path = markdownPath(file, link.dataset.projectLink ?? '')
    if (!path) {
      notice.textContent = 'This link does not point to a file in the opened folder.'
      return
    }
    notice.textContent = ''
    void open(path).catch((error) => {
      if (!lifetime.signal.aborted) notice.textContent = error instanceof Error ? error.message : String(error)
    })
  }, { signal: lifetime.signal })

  render(editor.contents.peek())
  const stop = effect(() => {
    const source = editor.contents.value
    clearTimeout(timeout)
    if (source !== rendered) timeout = setTimeout(() => render(source), 120)
  })
  const close = () => {
    stop()
    clear()
    lifetime.abort()
    editor.signal.removeEventListener('abort', close)
  }
  editor.signal.addEventListener('abort', close, { once: true })
  return close
}
