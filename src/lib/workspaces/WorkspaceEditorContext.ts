import { createContext } from 'react'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

/** The document presentation shared by sibling Areas in this Workspace. */
export const WorkspaceEditorContext = createContext<
  EditorAreaGroup | undefined
>(undefined)
