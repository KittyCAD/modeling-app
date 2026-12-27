import type { InputOf } from 'plankton'
import type { ProjectTarget } from '@src/lib/projectSession/address'
import type { navigationFacet } from '@src/lib/workspaces/registry/contract'
import {
  projectWorkspaceHref,
  workspaceIdFromSearch,
} from '@src/lib/workspaces/tabs'

type Navigation = InputOf<typeof navigationFacet>
// An explicit file takes precedence over a workspace's project-only default.
function projectTarget(
  file: string | null,
  workspace: string | null,
  projectOnly: boolean
): ProjectTarget {
  if (file !== null) return { kind: 'file', path: file }
  if (
    projectOnly ||
    workspace === 'project' ||
    workspace === 'interface-project' ||
    workspace?.startsWith('user.project.') ||
    workspace?.startsWith('shared.project.')
  )
    return { kind: 'project' }
  return { kind: 'entrypoint' }
}

export const projectNavigation = {
  kind: 'project',
  read: ({ searchParams }: URL) => {
    const workspace = workspaceIdFromSearch(searchParams)
    const projectOnly = searchParams.get('scope') === 'project'
    return {
      target: projectTarget(searchParams.get('file'), workspace, projectOnly),
      workspace,
      projectOnly: projectOnly || undefined,
    }
  },
  publish: projectWorkspaceHref,
} satisfies Navigation

/** The loader and the mounted Tab must agree on the destination and its publisher. */
export function resolveNavigation(
  url: URL,
  readers: readonly Navigation[] = [projectNavigation]
) {
  const matches = readers.flatMap((reader) => {
    if (reader.kind !== 'project') return []
    const destination = reader.read(url)
    return destination ? [{ ...destination, publish: reader.publish }] : []
  })
  if (matches.length === 1) return { ...matches[0], problem: undefined }
  // Keep an already mounted shell stable while its owner is unavailable.
  // Never open or publish a file from an ambiguous address.
  return {
    target: { kind: 'project' as const },
    workspace: null,
    projectOnly: true,
    publish: projectWorkspaceHref,
    problem: matches.length
      ? 'Multiple providers match this project address.'
      : 'No provider can open this project address.',
  }
}
