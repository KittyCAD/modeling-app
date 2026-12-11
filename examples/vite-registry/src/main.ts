import staticFactories from 'virtual:static-contributions'
import { createPluginRuntime } from './core/plugin-runtime.ts'
import { createRegistry } from './core/registry.ts'
import { demoAction } from './plugins/demo/contributions.ts'
import { createDemoAction } from './plugins/demo/controller.ts'
import { workspace } from './workspace/contract.ts'
import { extensionApi } from './workspace/extension-api.ts'
import { mountWorkspace } from './workspace/shell.ts'

const registry = createRegistry(workspace, staticFactories)
const runtime = createPluginRuntime(extensionApi, registry.replaceLive)
mountWorkspace(registry, new Map([[demoAction, createDemoAction(runtime)]]))
