import type { InputOf } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Entry } from '@src/lib/navigation/entry'
import type { ProjectTarget } from '@src/lib/projectSession/address'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { navigationFacet } from '@src/lib/workspaces/registry/contract'
import {
  projectWorkspaceHref,
  type WorkspaceTab,
  workspaceIdFromSearch,
} from '@src/lib/workspaces/tabs'

type Navigation = InputOf<typeof navigationFacet>

// Use the original URL while its file exists. If it disappeared, a retained
// tab can follow a rename even while settings or the editor are loading.
export function tabFileTarget(
  target: ProjectTarget,
  state: Entry['state'],
  items: ReadonlySignal<readonly WorkspaceTab[]> | undefined,
  opening: OpenProjectSession | undefined
): ProjectTarget {
  if (target.kind !== 'file') return target
  const retainedTab = () => {
    const current = items
      ?.peek()
      .find((tab) => tab.id === state?.workspaceTabId)
    if (current?.scope === 'project' && current.opening === opening)
      return current
  }
  if (state?.resumeTabFile !== true && !retainedTab()) return target
  return {
    kind: 'entrypoint',
    preferredFile: target.path,
    retainedFile: () => retainedTab()?.file,
  }
}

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
