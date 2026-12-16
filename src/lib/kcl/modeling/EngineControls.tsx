import { useSignals } from '@preact/signals-react/runtime'
import { defaultStatusBarItemClassNames } from '@src/components/StatusBar/StatusBar'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'

export function EngineControls({ context }: { context: ModelingViewContext }) {
  useSignals()
  const view = context.engine
  if (!view || view.options.value.length < 2) return null
  const label = view.options.value.find(
    (option) => option.id === view.current.value
  )?.label
  const linked = view.linked.value
  const state = context.viewExecution.state.value
  const topology =
    state.stale || state.running || state.error
      ? undefined
      : view.topology.value
  const elapsed =
    context.session.resource.value?.runtime.executionElapsedMs.value
  return (
    <div className="flex flex-wrap items-stretch text-xs">
      <select
        aria-label="Engine for this view"
        className="bg-2 text-2 border-none px-1 text-xs"
        value={view.override.value ?? ''}
        onChange={(event) => {
          view.override.value = event.target.value || undefined
        }}
      >
        <option value="">
          {view.override.value ? 'Use default engine' : label + ' (default)'}
        </option>
        {view.options.value.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {linked === undefined ? (
        <button
          type="button"
          className={defaultStatusBarItemClassNames}
          onClick={view.compare}
          title={'Open ' + view.other.value?.label + ' beside this view'}
        >
          Compare with other engine
        </button>
      ) : (
        <>
          <button
            type="button"
            className={defaultStatusBarItemClassNames}
            aria-pressed={linked}
            onClick={view.toggleLink}
          >
            {linked ? 'Unlink cameras' : 'Link cameras'}
          </button>
          {topology && (
            <span
              className="self-center px-1"
              title="Topology in the displayed GLB"
            >
              {topology.solids} {topology.solids === 1 ? 'solid' : 'solids'} ·{' '}
              {topology.faces} faces · {topology.edges} edges
            </span>
          )}
          {elapsed != null && (
            <span className="self-center px-1">{Math.round(elapsed)} ms</span>
          )}
          <button
            type="button"
            className={defaultStatusBarItemClassNames}
            aria-label={'Close ' + label + ' view'}
            onClick={view.close}
          >
            Close view
          </button>
        </>
      )}
    </div>
  )
}
