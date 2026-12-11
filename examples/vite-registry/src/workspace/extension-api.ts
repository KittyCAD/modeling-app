import { signal } from '@preact/signals-core'
import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import type { createSettings } from '../settings/settings.ts'
import { workspace } from './contract.ts'
import type { ExtensionModule } from '../core/plugin-runtime.ts'

export function createExtensionApi(settings: Pick<ReturnType<typeof createSettings>, 'observe' | 'set'>) {
  return Object.freeze({ contribute, contributeFrom, factory, signal, settings, workspace })
}
export type WorkspaceExtension = ExtensionModule<ReturnType<typeof createExtensionApi>>
