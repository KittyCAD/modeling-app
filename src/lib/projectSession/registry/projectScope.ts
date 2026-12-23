import type { TabScope } from '@src/lib/workspaces/registry/tabScopes'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { projectRoute } from '@src/lib/navigation/paths'

/** A Tab retains the opening across workspace and file changes. Only closing
 * that Tab or retiring its opening ends this claim. */
function retainTab(
  opening: OpenProjectSession,
  retain: ProjectSessionService['retain'],
  close: () => void
) {
  if (opening.signal.aborted)
    return new Error('Project opening already retired')
  const release = retain(opening)
  if (release instanceof Error) return release
  opening.signal.addEventListener('abort', close, { once: true })
  return () => {
    opening.signal.removeEventListener('abort', close)
    release()
  }
}

export const projectScope = {
  id: 'project' as const,
  retainTab,
  select: projectRoute,
  context(path: string): ProjectAddress | undefined {
    const match = /^\/(local|project)\/([^/]+)\/?$/.exec(path)
    if (!match) return
    try {
      const value = decodeURIComponent(match[2])
      return match[1] === 'local'
        ? { type: 'local', path: value }
        : { type: 'cloud', projectId: value }
    } catch {
      return
    }
  },
} satisfies TabScope<ProjectAddress> & { retainTab: typeof retainTab }
