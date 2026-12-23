import { contract, Facet } from 'plankton'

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

// Address contributions refer to the actual token. Replacing an extension
// cannot silently hand an old address to another scope with the same name.
export const { tabScopeFacet } = contract({
  tabScopeFacet: new Facet<ScopeToken, ReadonlyMap<string, ScopeToken>>(
    'workspaces.tabScopes',
    (items) => {
      const scopes = new Map<string, ScopeToken>()
      for (const scope of items) {
        if (scopes.has(scope.id)) {
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Ambiguous Plankton configuration.
          throw new Error('Duplicate Tab scope ' + scope.id)
        }
        scopes.set(scope.id, scope)
      }
      return scopes
    }
  ),
})
