import { contribute, Facet, slot, type Extension, type Scope } from 'plankton'
import { isErr } from '@src/lib/trap'

type Contributions = ReadonlyMap<string, readonly Extension[]>

/** Publish the namespace index alongside its contributions so both have the same lifetime. */
export function createPluginPublication(
  scope: Pick<Scope, 'observe' | 'replace'>
) {
  const content = slot([])
  const index = new Facet(
    'personalPlugins.published',
    (values: readonly Contributions[]) => values[0]
  )
  const published = scope.observe(index)

  // The registry queue covers this read as well as the replacement below.
  async function replace(
    namespace: string,
    items: readonly Extension[] | undefined
  ) {
    const next = new Map(published.value)
    if (items) next.set(namespace, items)
    else next.delete(namespace)
    try {
      await scope.replace(content, [
        contribute(index, () => next),
        ...next.values(),
      ])
    } catch (cause) {
      // Plankton can reject after committing, during observer notification,
      // cleanup, or startup. Only a rejected candidate is safe to dispose.
      if (published.value !== next)
        return isErr(cause) ? cause : new Error(String(cause))
      console.error(
        'Plugin contributions committed with lifecycle errors',
        cause
      )
    }
    return undefined
  }

  return { content, replace }
}
