import { svgDocument } from '@src/lib/image/svg'
import { imageDecodeFailed } from '@src/lib/image/diagnostics'
import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import type { EditorSurfaceProps } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { ImageCanvas } from '@src/lib/image/ImageCanvas'

export default function ImageView({ editor }: EditorSurfaceProps) {
  useSignals()
  const src = editor.src.value
  const type = editor.classification.value?.mediaType
  const bytes = editor.binary?.value
  const svg = svgDocument(editor)
  const text = svg?.text
  const failed = bytes ? imageDecodeFailed(bytes) : svg?.failed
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
  return (
    <ImageCanvas
      onDecode={
        failed
          ? (success) => {
              failed.value = !success
            }
          : undefined
      }
      key={src}
      source={source}
      name={fsZds.basename(src)}
    />
  )
}
