import type {
  GlobalNavigation,
  GlobalResource,
  Navigation,
} from '@src/lib/workspaces/registry/contract'

/** One query field selects one resource. Repeated or empty values must never
 * become fetchable IDs, even if the first value looks valid. */
export function globalNavigation(
  key: string,
  select: (id: string | null) => GlobalResource
): GlobalNavigation {
  return {
    kind: 'global',
    read(params) {
      const values = params.getAll(key)
      if (values.length === 0) return
      return select(values.length === 1 && values[0] ? values[0] : null)
    },
    publish: (id) => ({ [key]: id }),
  }
}

export function resolveGlobalResource(
  params: URLSearchParams,
  readers: readonly Navigation[],
  fallback: () => string | undefined,
  available: (workspace: string) => boolean
): GlobalResource | undefined {
  const matches = readers.flatMap((reader) => {
    if (reader.kind !== 'global') return []
    const resource = reader.read(params)
    return resource ? [resource] : []
  })
  const resource = matches[0]
  if (!resource) return
  let problem = resource.problem
  if (matches.length > 1) problem = 'Multiple resources match this address.'
  else if (resource.missingWorkspace && !available(resource.defaultWorkspace))
    problem = resource.missingWorkspace
  if (!problem) return resource
  return {
    kind: 'unavailable',
    id: null,
    label: 'Unavailable resource',
    defaultWorkspace: fallback() ?? resource.defaultWorkspace,
    problem,
  }
}
