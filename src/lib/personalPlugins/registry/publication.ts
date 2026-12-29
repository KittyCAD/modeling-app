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

  // All installations share one slot. Read the current map inside the queue
  // so two simultaneous updates cannot overwrite each other's commands.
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
      // Plankton can commit the new commands and then report a cleanup or
      // startup error. If the registry holds this exact map, returning an
      // error would tell the session to dispose callbacks that are in use.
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
