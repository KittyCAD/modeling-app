import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import type { KclManager } from '@src/lang/KclManager'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { createContext } from 'react'

/** The project conversation may borrow selection and editing from the current Modeling view. */
export interface ZookeeperModel {
  model: KclManager
  signal: AbortSignal
  selection: ReadonlySignal<Selections>
}

export const ProjectZookeeperContext = createContext<
  | {
      editor: ReadonlySignal<Editor | undefined>
      controller: ReadonlySignal<ZookeeperSessionController | undefined>
      model: ReadonlySignal<ZookeeperModel | undefined>
    }
  | undefined
>(undefined)
