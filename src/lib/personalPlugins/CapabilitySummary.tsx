import type { PluginMetadata } from '@zoo/zds-plugin'

export function CapabilitySummary({
  contracts,
}: {
  contracts?: Pick<PluginMetadata, 'provides' | 'requires'>
}) {
  return (
    <>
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
    </>
  )
}
