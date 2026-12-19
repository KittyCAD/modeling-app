import { contribute } from 'plankton'
import { composerAttachmentsFacet } from '@src/lib/composer/registry/contract'
import { FILE_EXPLORER_DRAG_TYPE } from '@src/components/Explorer/utils'
import type { ComposerAttachmentSource } from '@src/lib/composer/registry/contract'
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'

const fileSources: ComposerAttachmentSource[] = [
  {
    id: 'zookeeper.images',
    menu: { label: 'Attach images', run: ({ pick }) => pick('image/*') },
  },
  {
    id: 'zookeeper.files',
    menu: { label: 'Attach files', run: ({ pick }) => pick() },
    drop: {
      accepts: (types) =>
        types.includes('Files') && !types.includes(FILE_EXPLORER_DRAG_TYPE),
      read: (data) => Array.from(data.files),
    },
  },
]
export const fileContributions = fileSources.map((source) =>
  contribute(composerAttachmentsFacet, () => source)
)

export function previewFile(file: File, isPastedText: boolean) {
  return (
    <ZookeeperAttachment
      file={file}
      className="m-0 flex min-w-0 max-w-full items-center gap-1 border-0 bg-transparent p-0 text-left text-xs"
    >
      <ZookeeperAttachmentPreview
        compact
        file={file}
        isPastedText={isPastedText}
      />
    </ZookeeperAttachment>
  )
}
