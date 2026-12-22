import type { InputOf } from 'plankton'
import type { navigationFacet } from '@src/lib/workspaces/registry/contract'
import {
  projectWorkspaceHref,
  workspaceIdFromSearch,
} from '@src/lib/workspaces/tabs'

type Navigation = InputOf<typeof navigationFacet>
export const projectNavigation = {
  read: (url: URL) => ({
    file: url.searchParams.get('file'),
    ...(url.searchParams.get('scope') === 'project' && { projectOnly: true }),
    workspace: workspaceIdFromSearch(url.searchParams),
  }),
  publish: projectWorkspaceHref,
} satisfies Navigation

/** The loader and the mounted Tab must agree on the destination and its publisher. */
export function resolveNavigation(
  url: URL,
  readers: readonly Navigation[] = []
) {
  for (const reader of readers) {
    const target = reader.read(url)
    if (target) return { target, publish: reader.publish }
  }
  return {
    target: projectNavigation.read(url),
    publish: projectNavigation.publish,
  }
}
