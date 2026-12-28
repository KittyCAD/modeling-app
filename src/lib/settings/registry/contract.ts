import type {
  PreparedProjectSettings,
  ProjectSettingsTarget,
} from '@src/lib/settings/project'

import { inputs, observeService, observe } from '@src/registry/inputs'
import type { ReadonlySignal } from '@preact/signals-core'
import {
  type ExtensionSettingsContribution,
  mergeExtensionSettings,
  type ResolvedExtensionSettings,
} from '@src/lib/settings/extensionSettings'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { SettingsStore } from '@src/lib/settings/store'
import { contract, Facet, service } from 'plankton'
export type SettingsRegistryService = {
  store: SettingsStore
  current: ReadonlySignal<SettingsType>
  get: () => SettingsType
  edit: SettingsStore['edit']
  useSettings: () => SettingsType
}

/**
 * App-owned settings extension point.
 *
 * The facet combines domain definitions. The service exposes the live value
 * signals, scoped edits and project lifetimes owned by the store.
 */
export const settingsContract = contract({
  settingsService: service<SettingsRegistryService>('settings.service'),
  settingsFacet: new Facet<
    ExtensionSettingsContribution,
    ResolvedExtensionSettings
  >('settings', (inputs) =>
    inputs.length ? mergeExtensionSettings(inputs) : {}
  ),
})

export const { settingsService, settingsFacet } = settingsContract

export const observations = inputs({
  settingsService: observeService(settingsService),
  settingsFacet: observe(settingsFacet),
})

/**
 * Read a project's settings before making it active. Apply them once its project
 * session exists, and bind settings cleanup and project writes to that session.
 */
export const projectSettingsService = service<{
  prepare: (
    target: ProjectSettingsTarget,
    signal: AbortSignal
  ) => Promise<PreparedProjectSettings>
}>('settings.project')
