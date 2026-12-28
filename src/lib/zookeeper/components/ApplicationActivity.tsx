import {
  simulationChoices,
  type SimulationDecision,
} from '@src/lib/zookeeper/simulationConsent'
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

export function ActivityGroup({
  turn,
  follow,
}: {
  turn: ActivityTurn
  follow?: Follow
}) {
  useSignals()
  const actions = turn.actions.value
  const pending = turn.pending.value
  const notice = turn.notice.value
  const simulation = turn.simulation.value
  const previous = useRef({
    length: actions.length,
    pending,
    notice,
    simulation,
  })
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { length: actions.length, pending, notice, simulation }
    const scroll = follow?.scroll.current
    if (
      scroll &&
      follow.enabled.current &&
      (actions.length > last.length ||
        (simulation && simulation !== last.simulation) ||
        (pending && pending !== last.pending) ||
        (notice && notice !== last.notice))
    ) {
      follow.follow(scroll)
    }
  }, [actions.length, pending, notice, simulation, follow])
  if (!actions.length && !pending && !notice && !simulation) return null
  const choice = (decision: SimulationDecision) => (
    <button
      type="button"
      className="m-0 rounded-md border b-4 bg-default px-2 py-1.5 text-xs font-medium text-default hover:bg-3"
      onClick={() => simulation?.choose(decision)}
    >
      {simulationChoices[decision]}
    </button>
  )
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
      {simulation && (
        <fieldset className="min-w-0 border-none p-0">
          <legend className="text-sm font-medium text-default">
            Run this simulation?
          </legend>
          {simulation.summary && (
            <p className="my-2 max-h-64 overflow-y-auto whitespace-pre-line break-words text-default">
              {simulation.summary}
            </p>
          )}
          <p>This run uses credits. The total cost is unknown.</p>
          <div className="my-2 flex flex-wrap gap-1.5">
            {choice('allow_once')}
            {choice('always_allow')}
            {choice('never')}
            <button
              type="button"
              className={control}
              onClick={simulation.cancel}
            >
              Cancel
            </button>
          </div>
          <p>
            Always Allow and Never apply to all projects. Change them in
            Settings &gt; Zookeeper.
          </p>
        </fieldset>
      )}
      {notice && <span role="status">{notice}</span>}
    </div>
  )
}
