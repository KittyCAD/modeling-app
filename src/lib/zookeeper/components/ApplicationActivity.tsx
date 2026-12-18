import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { ActivityTurn } from '@src/lib/zookeeper/applicationActivity'
import type { ApplicationAction } from '@src/lib/zookeeper/clientCommands'

interface Follow {
  scroll: RefObject<HTMLDivElement | null>
  enabled: RefObject<boolean>
  follow: (scroll: HTMLDivElement) => void
}

export function ApplicationActivity({
  requestId,
  follow,
}: {
  requestId: string
  follow?: Follow
}) {
  useSignals()
  const controller = useContext(ProjectZookeeperContext)?.controller.value
  const id = controller?.currentConversationId.value
  const turn = id && controller?.activity?.lookup(id, requestId)
  if (!turn) return null
  return <ActivityGroup turn={turn} follow={follow} />
}

function ActivityGroup({
  turn,
  follow,
}: {
  turn: ActivityTurn
  follow?: Follow
}) {
  useSignals()
  const actions = turn.actions.value
  const pending = turn.pending.value
  const sketchStep = turn.sketchStep.value
  const notice = sketchStep?.instruction ?? turn.notice.value
  const previous = useRef({ length: actions.length, pending, notice })
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { length: actions.length, pending, notice }
    const scroll = follow?.scroll.current
    if (
      scroll &&
      follow.enabled.current &&
      (actions.length > last.length ||
        (pending && pending !== last.pending) ||
        (notice && notice !== last.notice))
    ) {
      follow.follow(scroll)
    }
  }, [actions.length, pending, notice, follow])
  if (!actions.length && !pending && !notice) return null
  const control =
    'm-0 shrink-0 rounded border-0 bg-transparent px-2 py-1 text-xs font-medium text-default underline-offset-2 hover:bg-3 hover:underline disabled:opacity-50'
  const canUndo = (action: ApplicationAction) =>
    !!action.undo && action.canUndo?.() !== false
  const row = (action: ApplicationAction, index: number) => (
    <div key={index} className="flex items-center justify-between gap-2">
      <span>{action.label}</span>
      {action.undo && (
        <button
          type="button"
          className={control}
          disabled={turn.busy.value || !canUndo(action)}
          title={
            canUndo(action)
              ? undefined
              : 'Already undone or no longer safe to undo'
          }
          onClick={() => void turn.undo(action)}
        >
          Undo
        </button>
      )}
    </div>
  )
  return (
    <div className="relative mx-4 mb-2 flex flex-col gap-1 rounded-md bg-2 px-3 py-2 text-xs text-2">
      {actions.length > 1 ? (
        <details>
          <summary className="cursor-pointer py-1 pr-16">
            {actions.length} application actions
          </summary>
          {actions.map(row)}
        </details>
      ) : (
        actions.map(row)
      )}
      {actions.length > 1 && actions.some(canUndo) && (
        <button
          type="button"
          className={control + ' absolute top-2 right-1'}
          disabled={turn.busy.value}
          onClick={() => void turn.undo()}
        >
          Undo all
        </button>
      )}
      {pending && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-32 flex-1">
            You’re using {pending.tool}. I’ll wait. Can I continue when you’re
            done?
          </span>
          <button
            type="button"
            className={control + ' bg-3'}
            onClick={() => turn.continue()}
          >
            Continue
          </button>
        </div>
      )}
      {notice && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="min-w-32 flex-1">
            {notice}
          </span>
          {sketchStep && (
            <button
              type="button"
              className={control}
              onClick={sketchStep.cancel}
            >
              Stop guiding
            </button>
          )}
        </div>
      )}
    </div>
  )
}
