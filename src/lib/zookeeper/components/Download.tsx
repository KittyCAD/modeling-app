import { ActionButton } from '@src/components/ActionButton'
import type { MlCopilotFile } from '@kittycad/lib'
import type { ReplyContext } from '@src/lib/zookeeper/next/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { getZookeeperAttachmentKey } from '@src/lib/zookeeper/results'
import { ZookeeperAttachment } from '@src/lib/zookeeper/next/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
export function Download({
  file,
  downloads,
  preview = false,
}: {
  file: MlCopilotFile
  downloads: ReplyContext['downloads']
  preview?: boolean
}) {
  useSignals()
  const ref = file.attachment_ref
  const state = ref && downloads.states.value[getZookeeperAttachmentKey(ref)]
  const resolved = state?.status === 'loaded' ? state.file : file
  const data = resolved.data
  return (
    <>
      {preview && data.length > 0 && (
        <ZookeeperAttachment
          file={resolved}
          className="block max-w-full cursor-zoom-in overflow-hidden rounded"
        >
          <ZookeeperAttachmentPreview file={resolved} inline />
        </ZookeeperAttachment>
      )}
      <ActionButton
        Element="button"
        variant="secondary"
        size="sm"
        iconStart={{ icon: 'download' }}
        className="max-w-full text-xs"
        title={file.name}
        type="button"
        disabled={state?.status === 'loading' || (!ref && !data.length)}
        onClick={() => {
          if (!data.length) {
            if (ref) downloads.fetch(ref)
            return
          }
          const a = document.createElement('a')
          a.download = file.name
          a.href = URL.createObjectURL(
            new Blob([new Uint8Array(data)], {
              type: 'application/octet-stream',
            })
          )
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 1000)
        }}
      >
        {data.length
          ? 'Download'
          : state?.status === 'error'
            ? 'Retry'
            : state?.status === 'loading'
              ? 'Loading'
              : ref
                ? 'Load'
                : 'Unavailable'}{' '}
        <span className="min-w-0 truncate">{file.name}</span>
      </ActionButton>
    </>
  )
}
