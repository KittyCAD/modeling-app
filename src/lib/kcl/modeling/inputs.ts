import { type ReadonlySignal } from '@preact/signals-core'
import type { ConnectionManager } from '@src/lib/engineConnection'
import type { Project, LegacyProjectMetadata } from '@src/lib/project'
import type RustContext from '@src/lib/rustContext'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { CommandBar } from '@src/lib/commands/commandBar'
import { type FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/** Services captured by an individual Modeling view when it opens. */
export interface InteractionInputs {
  /** Opening metadata used to resolve project-relative imports. */
  project: ReadonlySignal<
    (LegacyProjectMetadata & Pick<Project, 'cloudProjectId'>) | undefined
  >
  /** Storage for model exports. */
  fileOperations: FileOperationsRegistryService
  wasmInstancePromise: Promise<ModuleType>
  commandBar: Pick<CommandBar, 'send' | 'phase'>
  engineCommandManager: ConnectionManager
  rustContext: RustContext
}
