import type { ComponentType } from 'react'
import type { Editor } from '@src/lib/editors/registry/contract'
import { Facet } from 'plankton'

/** Views edit only the invocation's draft. Target access stays with the tool. */
export interface EditorDialogView {
  id: string
  title: string
  documentType: string
  Component: ComponentType<{ draft: Editor }>
}

export const editorDialogViewsFacet = new Facet(
  'editor.dialog.views',
  (views: readonly EditorDialogView[]) => views
)

export interface DialogRequest<T> {
  title: string
  documentType: string
  contents: string
  /** Parse without applying changes. The tool receives only the latest accepted result. */
  parse: (text: string, signal: AbortSignal) => T | Error | Promise<T | Error>
}
export type CollectDialog = <T>(request: DialogRequest<T>) => Promise<T | Error>
