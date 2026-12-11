import { contribute, factory } from '../core/architecture.ts'
import { workspace } from './contract.ts'
import type { ExtensionModule } from '../core/plugin-runtime.ts'

export const extensionApi = Object.freeze({ contribute, factory, workspace })
export type WorkspaceExtension = ExtensionModule<typeof extensionApi>
