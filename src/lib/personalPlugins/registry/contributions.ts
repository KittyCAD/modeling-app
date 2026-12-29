import type { Contributions, ContributionVersions } from '@zoo/zds-plugin'

/** Adding a contribution to the SDK requires choosing its major here and in the SDK. */
const v1Contracts = {
  command: 'command@1',
} satisfies { [K in keyof Contributions]: `${K}@${ContributionVersions[K]}` }

import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import type { PluginManifest } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { type Extension, Facet } from 'plankton'

/**
 * A trusted ZDS feature translates a guest value into a Plankton extension.
 * Keep preparation free of side effects. A later contribution can still
 * invalidate the whole batch before the registry sees it.
 */
export interface PersonalContributionAdapter {
  contract: `${string}@${number}`
  requiredPermissions: readonly string[]
  prepare: (
    definition: unknown,
    context: {
      namespace: string
      manifest: PluginManifest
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
    const kind = contribution.kind
    // The guest chooses this key. Ignore inherited names such as constructor.
    if (!Object.hasOwn(v1Contracts, kind))
      return new Error(`Unknown API v1 contribution: ${kind}`)
    const contract = v1Contracts[kind as keyof typeof v1Contracts]
    const matches = adapters.filter((adapter) => adapter.contract === contract)
    // Two matching adapters would make permission checks depend on load order.
    if (matches.length !== 1)
      return new Error(`Expected one adapter for ${contract}`)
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
    })
    if (isErr(item)) return item
    items.push(item)
  }
  return items
}
