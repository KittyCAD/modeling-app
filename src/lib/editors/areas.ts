import { createElement, type ComponentType } from 'react'
import type {
  EditorAreaContribution,
  EditorAreaHost,
  EditorAreaProps,
  EditorSurfaceProps,
  EditorAreaMetadata,
} from '@src/lib/editors/registry/contract'

type PlainArea = EditorAreaMetadata & {
  Component: ComponentType<EditorSurfaceProps>
}
type ContextualArea<C> = EditorAreaMetadata & {
  Component: ComponentType<EditorAreaProps<C>>
}

/** Capture the provider's context type before inferring component props, then package both together. */
export function defineEditorArea<C>(
  provider: (host: EditorAreaHost) => C | Error
): (definition: ContextualArea<C>) => EditorAreaContribution
export function defineEditorArea(definition: PlainArea): EditorAreaContribution
export function defineEditorArea<C>(
  input: PlainArea | ((host: EditorAreaHost) => C | Error)
):
  | EditorAreaContribution
  | ((definition: ContextualArea<C>) => EditorAreaContribution) {
  if (typeof input === 'function') {
    return ({ Component, ...metadata }) => ({
      ...metadata,
      scope: 'file',
      bind: (host) => {
        const context = input(host)
        if (context instanceof Error) return context
        return function BoundEditorArea(props) {
          return createElement(Component, { ...props, context })
        }
      },
    })
  }
  const { Component, ...metadata } = input
  return { ...metadata, scope: 'file', bind: () => Component }
}
