import type { CapabilityId, PluginMetadata } from '@zoo/zds-plugin'
import type { PluginInstallation } from '@src/lib/personalPlugins/persistence'
import { isArray } from '@src/lib/utils'
import { isErr } from '@src/lib/trap'

import {
  incompatibleField,
  type TypedContracts as Contracts,
} from '@src/lib/personalPlugins/interfaces'

export class InterfaceConflict extends Error {
  constructor(
    message: string,
    readonly contract: string,
    readonly field: string
  ) {
    super(message)
  }
}

function isContract(value: unknown): value is CapabilityId {
  return (
    typeof value === 'string' &&
    /^[a-z][a-z0-9-]{0,63}\/[a-z][a-z0-9-]{0,63}$/.test(value)
  )
}

/** The provider owns its manifest ID's namespace. IDs identify local contracts, not trusted publishers. */
export function readContracts(
  id: string,
  fields: Record<string, unknown>
): Contracts | Error {
  const result: Contracts = {}
  for (const key of ['provides', 'requires'] as const) {
    const list = fields[key]
    if (list === undefined) continue
    if (!isArray(list) || list.length > 32 || !list.every(isContract))
      return new Error(
        `Use up to 32 ${key} entries like "fasteners/catalog" without a version suffix.`
      )
    if (new Set(list).size !== list.length)
      return new Error(`Duplicate ${key} entry.`)
    for (const contract of list) {
      const own = contract.startsWith(id + '/')
      if (key === 'provides' && !own)
        return new Error(`Provide only contracts under ${id}/.`)
      if (key === 'requires' && own)
        return new Error('A plugin cannot require its own capabilities.')
    }
    result[key] = [...list].sort()
  }
  return result
}

export function sameContracts(a: Contracts, b: Contracts) {
  if (a.exchange !== b.exchange) return false
  if (a.interfaces?.signature !== b.interfaces?.signature) return false
  return (['provides', 'requires'] as const).every(
    (key) => (a[key] ?? []).join(',') === (b[key] ?? []).join(',')
  )
}

export interface Provider {
  installation: PluginInstallation
  running: boolean
}

/** Resolve only published installations. Match the whole name independently of the release label. */
export function requirementsError(
  consumer: Contracts,
  providers: readonly Provider[]
): Error | undefined {
  for (const contract of consumer.requires ?? []) {
    const id = contract.slice(0, contract.indexOf('/'))
    const installed = providers.find((p) => p.installation.pluginId === id)
    const matches = providers.filter((p) =>
      p.installation.provides?.includes(contract)
    )
    if (matches.length > 1)
      return new Error(
        `More than one copy of ${id} is installed. Keep one copy.`
      )
    if (!matches.length)
      return new Error(
        installed
          ? `${installed.installation.name} does not provide the requested capability.`
          : `Install the “${id}” plugin first.`
      )
    const field = incompatibleField(consumer, matches[0].installation, contract)
    if (field)
      return new InterfaceConflict(
        `This plugin needs a different version of ${matches[0].installation.name}.`,
        contract,
        field
      )
    if (!matches[0].running)
      return new Error(
        `Waiting for ${matches[0].installation.name}. Check that it’s enabled and running.`
      )
  }
}

/** Preflight the proposed replacement before writing either the snapshot or preferences. */
export function installationError(
  candidate: Pick<PluginMetadata, 'id' | 'name' | 'provides' | 'requires'> &
    Contracts,
  providers: readonly Provider[]
): Error | undefined {
  const others = providers.filter(
    (p) => p.installation.pluginId !== candidate.id
  )
  for (const { installation } of others) {
    if (!installation.enabled) continue
    for (const required of installation.requires ?? []) {
      if (
        !required.startsWith(candidate.id + '/') ||
        !providers.some((p) => p.installation.provides?.includes(required))
      )
        continue
      const field = candidate.provides?.includes(required)
        ? incompatibleField(installation, candidate, required)
        : 'removed'
      if (field)
        return new InterfaceConflict(
          `Updating ${candidate.name} would stop ${installation.name} from working. Your installed copy is unchanged.`,
          required,
          field
        )
    }
  }
  const seen = new Set<string>()
  function visit(contracts: Contracts): Error | undefined {
    for (const required of contracts.requires ?? []) {
      const id = required.slice(0, required.indexOf('/'))
      if (id === candidate.id)
        return new Error(
          `${candidate.name} and its required plugins would wait for each other to start.`
        )
      if (seen.has(id)) continue
      seen.add(id)
      const provider = others.find((p) => p.installation.pluginId === id)
      if (provider) {
        const error = visit(provider.installation)
        if (isErr(error)) return error
      }
    }
  }
  return visit(candidate) ?? requirementsError(candidate, others)
}
