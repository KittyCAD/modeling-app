import type { ReadonlySignal } from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { createContext } from 'react'

export const projectHeaderControls = Symbol('project.header.controls')

/** The project opening rendered by the header and its contributions. */
export const ProjectHeaderSessionContext = createContext<
  | {
      session: OpenProjectSession
      activeEditor?: Editor
      hasValidModel: ReadonlySignal<boolean>
    }
  | undefined
>(undefined)
