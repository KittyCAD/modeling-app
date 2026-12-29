import type {
  PluginRuntime,
  GuestContribution,
} from '@src/lib/personalPlugins/runtime'
import type { PluginManifest } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { type Extension } from 'plankton'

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
  contract: (typeof v1Contracts)[keyof typeof v1Contracts]
  requiredPermissions: readonly string[]
  prepare: (
    definition: unknown,
    context: {
      namespace: string
      manifest: PluginManifest
      granted: (permission: string) => boolean
      owner: PersonalContributionOwner
      contributions: readonly GuestContribution[]
    }
  ) => Extension | Error
}

export function prepareContributions(
  runtime: PluginRuntime,
  namespace: string,
  adapters: readonly PersonalContributionAdapter[],
  owner: PersonalContributionOwner = { kind: 'preview' }
): Extension[] | Error {
  const items: Extension[] = []
  for (const contribution of runtime.contributions) {
    const kind = contribution.kind
    if (kind === 'service')
      return new Error('Service handlers are private to the broker')
    const contract = v1Contracts[kind]
    const matches = adapters.filter((adapter) => adapter.contract === contract)
    if (matches.length !== 1)
      return new Error(`Expected one adapter for ${contract}`)
    const adapter = matches[0]
    if (
      adapter.requiredPermissions.some(
        (permission) => !runtime.allows(permission)
      )
    ) {
      return new Error(
        `Permission denied for contribution: ${contribution.kind}`
      )
    }
    const item = adapter.prepare(contribution.definition, {
      namespace,
      manifest: runtime.source.manifest,
      granted: (permission) => runtime.allows(permission),
      owner,
      contributions: runtime.contributions,
    })
    if (isErr(item)) return item
    items.push(item)
  }
  return items
}

import { PluginCallback } from '@src/lib/personalPlugins/runtime'

export function readCommandContribution(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,63}$/.test(value.id) ||
    !('title' in value) ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    value.title.length > 120
  ) {
    return new Error('Commands require a short id and title.')
  }
  if (!('run' in value) || !(value.run instanceof PluginCallback))
    return new Error('The command’s run property must be a function.')
  return {
    id: value.id,
    title: value.title,
    run: value.run.invoke,
    observedPermissions: value.run.observedPermissions,
  }
}
