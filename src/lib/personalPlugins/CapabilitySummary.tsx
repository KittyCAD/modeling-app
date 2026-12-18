import { InterfaceConflict } from '@src/lib/personalPlugins/capabilities'
import type { PluginMetadata } from '@zoo/zds-plugin'

export function CapabilitySummary({
  contracts,
}: {
  contracts?: Pick<PluginMetadata, 'provides' | 'requires'> & {
    exchange?: 'call' | 'serve'
  }
}) {
  if (!contracts?.provides?.length && !contracts?.requires?.length) return null
  return (
    <>
      {contracts.exchange === 'call' && (
        <p className="text-sm">
          Can send data to installed plugins named{' '}
          {Array.from(
            new Set(
              contracts.requires?.map((id) => id.slice(0, id.indexOf('/')))
            )
          ).join(', ')}
          . These plugins can keep the data and share it with other callers.
        </p>
      )}
      {contracts.exchange === 'serve' && (
        <p className="text-sm">
          Any approved caller can send data here and receive replies.
        </p>
      )}
      <details className="text-xs text-2">
        <summary className="cursor-pointer">Technical details</summary>
        {contracts?.provides?.length ? (
          <p className="break-all text-xs text-2">
            Provides {contracts.provides.join(', ')}
          </p>
        ) : null}
        {contracts?.requires?.length ? (
          <p className="break-all text-xs text-2">
            Requires {contracts.requires.join(', ')}
          </p>
        ) : null}
      </details>
    </>
  )
}

export function PluginConflict({ error }: { error: Error }) {
  return (
    <div role="alert" className="break-words text-sm">
      <p>{error.message}</p>
      {error instanceof InterfaceConflict && (
        <details className="mt-1 text-xs text-2">
          <summary className="cursor-pointer">What changed?</summary>
          <code>
            {error.contract} · {error.field}
          </code>
        </details>
      )}
    </div>
  )
}
