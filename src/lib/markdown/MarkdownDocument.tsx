import { useEffect, useMemo, useRef } from 'react'
import { attachSafeLinkHandler } from '@src/lib/markdown'
import { useProjectMarkdownFiles } from '@src/lib/markdown/ProjectMarkdownFiles'
import styles from './MarkdownPreview.module.css'

const imageTypes = new Map([
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['gif', 'image/gif'],
  ['ico', 'image/x-icon'],
  ['jpeg', 'image/jpeg'],
  ['jpg', 'image/jpeg'],
  ['png', 'image/png'],
  ['svg', 'image/svg+xml'],
  ['webp', 'image/webp'],
])

export function MarkdownDocument({ html }: { html: string }) {
  const root = useRef<HTMLDivElement>(null)
  const files = useProjectMarkdownFiles()
  const markup = useMemo(() => ({ __html: html }), [html])
  useEffect(() => {
    if (root.current) return attachSafeLinkHandler(root.current)
  }, [])

  useEffect(() => {
    if (!files || !root.current) return
    let active = true
    const urls: string[] = []
    const images = root.current.querySelectorAll<HTMLImageElement>(
      'img[data-project-image]'
    )
    const pending = new Map<string, Promise<string | undefined>>()
    for (const image of images) {
      const reference = image.dataset.projectImage ?? ''
      const type = imageTypes.get(
        /\.([a-z0-9]+)(?:[?#]|$)/i.exec(reference)?.[1].toLowerCase() ?? ''
      )
      if (!type) continue
      let loaded = pending.get(reference)
      if (!loaded) {
        loaded = files.read(reference).then((bytes) => {
          if (!active || !bytes) return
          const url = URL.createObjectURL(
            new Blob([new Uint8Array(bytes)], { type })
          )
          urls.push(url)
          return url
        })
        pending.set(reference, loaded)
      }
      void loaded.then((url) => {
        if (active && url) image.src = url
      })
    }
    return () => {
      active = false
      for (const image of images) image.removeAttribute('src')
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [files, html])

  return (
    <div
      ref={root}
      className={`parsed-markdown ${styles.document}`}
      dangerouslySetInnerHTML={markup}
    />
  )
}
