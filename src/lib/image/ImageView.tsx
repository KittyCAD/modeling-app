import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import type { EditorSurfaceProps } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { ImageCanvas } from '@src/lib/image/ImageCanvas'
import { imageType } from '@src/lib/image/formats'

export default function ImageView({ editor }: EditorSurfaceProps) {
  useSignals()
  const src = editor.src.value
  const type = src && imageType(src)
  const bytes = editor.binary?.value
  const text =
    type === 'image/svg+xml' && !bytes ? editor.contents.value : undefined
  const source = useMemo(() => {
    // SVG stays editable in Code. Display it as an isolated image, never as app markup.
    if (text !== undefined)
      return (
        'data:image/svg+xml;charset=utf-8,' +
        encodeURIComponent(text.toWellFormed())
      )
    if (bytes && type && type !== 'image/svg+xml')
      return new Blob([bytes.slice()], { type })
  }, [bytes, text, type])
  if (!src || !source)
    return (
      <p role="status" className="p-4 text-sm">
        Open an image file to preview it.
      </p>
    )
  return <ImageCanvas key={src} source={source} name={fsZds.basename(src)} />
}
