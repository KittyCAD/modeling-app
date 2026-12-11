import { contribute, factory } from './architecture.ts'
import type { Factory } from './architecture.ts'
import { workspace } from './workspace-contract.ts'

export const extensionApi = Object.freeze({ contribute, factory, workspace })
export type ExtensionApi = typeof extensionApi

export interface ExtensionModule {
  activate: (api: ExtensionApi) => Factory
}
