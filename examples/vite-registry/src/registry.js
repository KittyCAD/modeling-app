// Each facet combines the ordered contributions of all currently mounted modules.
const header = 'headerItems'
const status = 'statusItems'
export const facets = { header, status }

function combine(modules, facet) {
  const items = modules.flatMap((module) => module[facet] ?? [])
  const seen = new Set()
  for (const item of items) {
    if (!item.id || typeof item.label !== 'string' || seen.has(item.id)) {
      throw new Error(`Invalid or duplicate item in ${facet}: ${item.id}`)
    }
    seen.add(item.id)
  }
  return items.sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
}

export function createRegistry(staticModules) {
  let published = new Map()
  const listeners = new Set()

  function replaceLive(module) {
    const modules = module ? [...staticModules, module] : staticModules
    published = new Map(
      Object.values(facets).map((facet) => [facet, combine(modules, facet)])
    )
    for (const listener of listeners) listener()
  }

  replaceLive()
  return {
    read: (facet) => published.get(facet),
    observe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    replaceLive,
  }
}
