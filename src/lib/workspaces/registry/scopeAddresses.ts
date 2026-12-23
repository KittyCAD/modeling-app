import { computed, type ReadonlySignal } from '@preact/signals-core'
import { contract, Facet } from 'plankton'
import type {
  ScopeToken,
  TabScope,
} from '@src/lib/workspaces/registry/tabScopes'

interface ScopeAddress {
  readonly scope: ScopeToken
  readonly prefix: string
  readonly select: (path: string) => string | undefined
  readonly publish: (selection: string) => string | undefined
}

/** A format can only construct its scope's context. An omitted writer is a
 * bookmark alias which canonicalizes to the context's published address. */
export function scopeAddress<Context>(
  scope: TabScope<Context>,
  prefix: string,
  format: NoInfer<{
    read: (segment: string) => Context | undefined
    write?: (context: Context) => string | undefined
  }>
): ScopeAddress {
  return {
    scope,
    prefix,
    select(path) {
      if (prefix === '/' && path !== '/') return
      const encoded =
        prefix === '/' ? '' : path.slice(prefix.length + 1).replace(/\/$/, '')
      if (prefix !== '/' && (!encoded || encoded.includes('/'))) return
      let segment: string
      try {
        segment = decodeURIComponent(encoded)
      } catch {
        return
      }
      const context = format.read(segment)
      if (context !== undefined) return scope.select(context)
    },
    publish(selection) {
      if (!format.write) return
      const context = scope.context(selection)
      if (context === undefined) return
      const segment = format.write(context)
      if (segment === undefined) return
      return prefix === '/' ? '/' : prefix + '/' + encodeURIComponent(segment)
    },
  }
}

export const { scopeAddressFacet } = contract({
  scopeAddressFacet: new Facet<ScopeAddress, readonly ScopeAddress[]>(
    'workspaces.scopeAddresses',
    (items) => {
      const seen = new Set<string>()
      for (const { prefix } of items) {
        if (!/^\/[a-z0-9-]*$/.test(prefix) || seen.has(prefix)) {
          // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Reject ambiguous Plankton configuration.
          throw new Error('Invalid or duplicate scope address ' + prefix)
        }
        seen.add(prefix)
      }
      return items
    }
  ),
})

export function scopeAddresses(
  scopes: ReadonlySignal<ReadonlyMap<string, ScopeToken>>,
  addresses: ReadonlySignal<readonly ScopeAddress[]>
) {
  return computed(() => {
    const registered = scopes.value
    const formats = addresses.value.filter(
      ({ scope }) => registered.get(scope.id) === scope
    )
    return {
      select(path: string) {
        const prefix = /^\/[^/]*/.exec(path)?.[0]
        const format = formats.find((item) => item.prefix === prefix)
        const pathname = format?.select(path)
        return pathname === undefined
          ? { pathname: path }
          : { pathname, owner: format }
      },
      publish: (selection: string) => {
        const paths = formats
          .map((item) => item.publish(selection))
          .filter((path) => path !== undefined)
        // Never elect a winner by extension order.
        return paths.length === 1 ? paths[0] : selection
      },
    }
  })
}
export type ScopeAddresses = ReturnType<typeof scopeAddresses>
