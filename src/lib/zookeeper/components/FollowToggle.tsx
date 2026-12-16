import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useSingletons } from '@src/lib/boot'
import { useFollowSession } from '@src/lib/zookeeper/useFollowSession'

export function FollowToggle({
  expanded,
  compact,
}: {
  expanded: boolean
  compact: boolean
}) {
  useSignals()
  const follow = useFollowSession()
  const { kclManager } = useSingletons()
  if (!follow) return null

  const checked = follow.following.value
  const frame = follow.display.value
  const status =
    checked && follow.running.value
      ? follow.stopping.value
        ? 'Stopping ZooKeeper…'
        : follow.notice.value ||
          (frame?.progressive ? `Building ${frame.path}…` : frame?.path) ||
          'Waiting for the first preview…'
      : undefined
  return (
    <button
      type="button"
      role="checkbox"
      aria-label="Follow ZooKeeper"
      aria-checked={checked}
      aria-describedby={status ? 'follow-zookeeper-status' : undefined}
      className={`m-1 flex h-8 shrink-0 items-center justify-center gap-1 rounded-md border-0 p-0 text-xs font-semibold focus-visible:outline focus-visible:outline-primary ${checked ? 'bg-ml-green text-black hover:bg-ml-green/90' : 'bg-3 text-2 hover:bg-2'}`}
      onClick={() => {
        if (checked && follow.handingOff.peek()) {
          kclManager.sceneInfra.localRenderer?.setFollowMesh(null)
        }
        follow.setFollow(!checked)
      }}
    >
      <CustomIcon
        name={checked ? 'eyeOpen' : 'eyeCrossedOut'}
        className="size-5"
        aria-hidden
      />
      {!compact && (expanded ? 'Follow ZooKeeper' : 'Follow')}
      {status && (
        <span className="sr-only" id="follow-zookeeper-status">
          {status}
        </span>
      )}
      <Tooltip position="left">
        {checked ? 'Stop following ZooKeeper' : 'Follow ZooKeeper'}
        {status && <div>{status}</div>}
      </Tooltip>
    </button>
  )
}
