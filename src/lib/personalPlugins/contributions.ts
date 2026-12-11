import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import type { PluginManifest } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { Facet, type Extension } from 'plankton'

/** Trusted core features own parsing and adaptation of each public contribution point. */
export interface PersonalContributionAdapter {
  kind: string
  requiredPermissions: readonly string[]
  prepare: (
    definition: unknown,
    context: {
      namespace: string
      manifest: PluginManifest
      invoke: PluginRuntime['invoke']
      hasCallback: PluginRuntime['hasCallback']
    }
  ) => Extension | Error
}

export const personalContributionAdaptersFacet = new Facet<
  PersonalContributionAdapter,
  readonly PersonalContributionAdapter[]
>('personalPlugins.contributionAdapters', (values) => values)

export function prepareContributions(
  runtime: PluginRuntime,
  manifest: PluginManifest,
  namespace: string,
  grants: ReadonlySet<string>,
  adapters: readonly PersonalContributionAdapter[]
): Extension[] | Error {
  const items: Extension[] = []
  for (const contribution of runtime.contributions) {
    const matches = adapters.filter(
      (adapter) => adapter.kind === contribution.kind
    )
    if (matches.length !== 1)
      return new Error(`Expected one adapter for ${contribution.kind}`)
    const adapter = matches[0]
    if (
      adapter.requiredPermissions.some(
        (permission) =>
          !manifest.permissions.includes(permission) || !grants.has(permission)
      )
    ) {
      return new Error(
        `Permission denied for contribution: ${contribution.kind}`
      )
    }
    const item = adapter.prepare(contribution.definition, {
      namespace,
      manifest,
      invoke: runtime.invoke,
      hasCallback: runtime.hasCallback,
    })
    if (isErr(item)) return item
    items.push(item)
  }
  return items
}
