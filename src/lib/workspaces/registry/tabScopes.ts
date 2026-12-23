import type { App } from '@src/lib/app'
import type {
  Load,
  LoadInput,
  LoadResult,
} from '@src/lib/navigation/navigation'
import { contract, contribute, Facet } from 'plankton'

export interface ScopeToken {
  readonly id: string
  readonly context: (selection: string) => unknown
}

/** A scope owns the context shared by Areas on a Tab. Its selection is internal
 * to the shell. Several public addresses can select the very same context. */
export interface TabScope<Context> extends ScopeToken {
  readonly id: string
  readonly select: (context: Context) => string
  readonly context: (selection: string) => Context | undefined
}

export type ScopeRegistration = {
  scope: ScopeToken
  bind: (app: App) => Load
}

/** Bind a typed context to the operation that prepares it for display. */
export function registerScope<Context>(
  scope: TabScope<Context>,
  load: (
    app: App,
    context: NoInfer<Context>,
    input: LoadInput
  ) => LoadResult | Promise<LoadResult>
) {
  const registration: ScopeRegistration = {
    scope,
    bind: (app) => (input) => {
      const context = scope.context(input.url.pathname)
      if (context === undefined)
        return Promise.reject(new Error('Invalid ' + scope.id + ' selection'))
      return load(app, context, input)
    },
  }
  return contribute(tabScopeFacet, () => registration)
}

// Address contributions refer to the actual token. Replacing an extension
// cannot silently hand an old address to another scope with the same name.
export const { tabScopeFacet } = contract({
  tabScopeFacet: new Facet<
    ScopeRegistration,
    ReadonlyMap<string, ScopeRegistration>
  >('workspaces.tabScopes', (items) => {
    const scopes = new Map<string, ScopeRegistration>()
    for (const item of items) {
      const { scope } = item
      if (scopes.has(scope.id)) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Ambiguous Plankton configuration.
        throw new Error('Duplicate Tab scope ' + scope.id)
      }
      scopes.set(scope.id, item)
    }
    return scopes
  }),
})
