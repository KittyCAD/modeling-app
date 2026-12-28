import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { reject } from '@src/lib/trap'
import { type ComponentPropsWithoutRef, useRef } from 'react'
import toast from 'react-hot-toast'

async function copyImage(image: HTMLImageElement) {
  const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight)
  const context = canvas.getContext('2d')
  if (!context) return reject('Could not create an image canvas.')
  context.drawImage(image, 0, 0)
  await navigator.clipboard.write([
    new ClipboardItem({ 'image/png': canvas.convertToBlob() }),
  ])
}

export function ZookeeperAttachmentImage({
  alt,
  ...props
}: ComponentPropsWithoutRef<'img'> & { alt: string }) {
  const imageRef = useRef<HTMLImageElement>(null)

  return (
    <>
      <img {...props} alt={alt} ref={imageRef} />
      <ContextMenu
        key={props.src}
        menuTargetElement={imageRef}
        guard={() =>
          Boolean(imageRef.current?.naturalWidth) &&
          typeof navigator.clipboard?.write === 'function'
        }
        items={[
          <ContextMenuItem
            key="copy-image"
            icon="clipboardPlus"
            onClick={() => {
              if (!imageRef.current) return
              copyImage(imageRef.current).then(
                () => toast.success('Copied image to clipboard.'),
                () => toast.error('Failed to copy image to clipboard.')
              )
            }}
          >
            Copy image
          </ContextMenuItem>,
        ]}
      />
    </>
  )
}
