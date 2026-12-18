import type {
  PluginRuntime,
  GuestContribution,
} from '@src/lib/personalPlugins/runtime'
import type { PluginManifest } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { type Extension, Facet } from 'plankton'

import type { Contributions, ContributionVersions } from '@zoo/zds-plugin'

/** Adding a contribution to the SDK requires choosing its major here and in the SDK. */
const v1Contracts = {
  command: 'command@1',
  settings: 'settings@1',
  executor: 'executor@1',
  editorView: 'editorView@1',
} satisfies { [K in keyof Contributions]: `${K}@${ContributionVersions[K]}` }

export type PersonalContributionOwner =
  | { kind: 'preview' }
  | { kind: 'personal'; installationId: string }

/** Trusted core features own parsing and adaptation of each public contribution point. */
export interface PersonalContributionAdapter {
  contract: `${string}@${number}`
  requiredPermissions: readonly string[]
  prepare: (
    definition: unknown,
    context: {
      namespace: string
      manifest: PluginManifest
      invoke: PluginRuntime['invoke']
      invokeData: PluginRuntime['invokeData']
      hasCallback: PluginRuntime['hasCallback']
      granted: (permission: string) => boolean
      owner: PersonalContributionOwner
      contributions: readonly GuestContribution[]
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
  adapters: readonly PersonalContributionAdapter[],
  owner: PersonalContributionOwner = { kind: 'preview' }
): Extension[] | Error {
  const items: Extension[] = []
  for (const contribution of runtime.contributions) {
    const kind = contribution.kind
    if (!Object.hasOwn(v1Contracts, kind))
      return new Error(`Unknown API v1 contribution: ${kind}`)
    const contract = v1Contracts[kind as keyof typeof v1Contracts]
    const matches = adapters.filter((adapter) => adapter.contract === contract)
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
      invoke: runtime.invoke,
      invokeData: runtime.invokeData,
      hasCallback: runtime.hasCallback,
      granted: (permission) =>
        manifest.permissions.includes(permission) && grants.has(permission),
      owner,
      contributions: runtime.contributions,
    })
    if (isErr(item)) return item
    items.push(item)
  }
  return items
}
