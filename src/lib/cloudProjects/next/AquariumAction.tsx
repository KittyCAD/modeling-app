import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { EditableCopyButton } from '@src/lib/cloudProjects/EditableCopyButton'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import { trap } from '@src/lib/trap'

export function AquariumAction(props: {
  className: string
  cloud: CloudStorageService
  projectId: string
  onOpen: () => void | Promise<void>
  onCopy: () => Promise<void>
}) {
  useSignals()
  const { cloud, projectId, className } = props
  const status = cloud.projectListStatus.value
  const [fallback, setFallback] = useState<boolean | 'retry'>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (status !== 'failed') {
      setFallback(undefined)
      return
    }
    if (fallback !== undefined) return
    const controller = new AbortController()
    const { signal } = controller
    void cloud.getProjectSharingInfo(projectId, signal).then(
      (info) => {
        if (!signal.aborted && info)
          setFallback(info.access?.can_edit ?? 'retry')
      },
      (error: unknown) => {
        if (signal.aborted) return
        const denied =
          error instanceof CloudApiError &&
          (error.status === 403 || error.status === 404)
        setFallback(denied ? false : 'retry')
      }
    )
    return () => controller.abort()
  }, [cloud, projectId, status, fallback])

  if (status === 'unloaded') return null
  const canEdit =
    status === 'loaded'
      ? cloud.projects.value.some(
          (entry) => entry.id === projectId && entry.access?.can_edit
        )
      : fallback
  if (canEdit === undefined) return null

  const onClick = () => {
    if (canEdit === 'retry') return setFallback(undefined)
    const pending = canEdit ? props.onOpen() : props.onCopy()
    if (!pending) return
    setBusy(true)
    void pending.catch(trap).finally(() => setBusy(false))
  }
  if (canEdit === false && !busy)
    return <EditableCopyButton className={className} onClick={onClick} />
  const label = canEdit === 'retry' ? 'Retry access check' : 'Open working copy'
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={onClick}
    >
      {canEdit === false ? 'Creating copy…' : label}
    </button>
  )
}
