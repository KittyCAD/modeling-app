import { signal } from '@preact/signals-core'
import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import { workspace } from './contract.ts'
import type { ExtensionModule } from '../core/plugin-runtime.ts'

export const extensionApi = Object.freeze({ contribute, contributeFrom, factory, signal, workspace })
export type WorkspaceExtension = ExtensionModule<typeof extensionApi>
