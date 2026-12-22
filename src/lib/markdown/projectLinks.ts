import { factory } from 'plankton'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { observations as projectInputs } from '@src/lib/projectSession/next/contract'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { navigationFacet } from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory, workspaceTabId } from '@src/lib/workspaces/tabs'
import { observe } from '@src/registry/inputs'
import { observations as routerInputs } from '@src/registry/contracts/router'
import { reportRejection } from '@src/lib/trap'

export interface ProjectDocumentLinks {
  open: (path: string, workspace?: string) => boolean
  follow: (src: string | undefined, href: string) => boolean
}

export function resolveProjectTextLink(
  src: string | undefined,
  href: string,
  files: readonly { path: string }[]
) {
  if (!src || /^(?:[a-z][a-z\d+.-]*:|\/|\\|#|\?)/i.test(href)) {
    return undefined
  }
  let relative: string
  try {
    relative = decodeURIComponent(href)
  } catch {
    return undefined
  }
  if (!/\.(?:md|json|kcl)$/i.test(relative)) {
    return undefined
  }
  const path = fsZds.join(fsZds.dirname(src), relative)
  return files.some((file) => file.path === path) ? path : undefined
}

export const projectDocumentLinks = factory({
  dependencies: {
    projects: projectInputs,
    router: routerInputs,
    navigation: observe(navigationFacet),
  },
  create: ({ projects, router, navigation }) => {
    const sessions = () => projects.projectSessionService.current.peek()
    function open(path: string, workspace?: string) {
      const session = sessions()?.currentSession.peek()
      const current = router.routerService.current.peek()
      if (!session || session.signal.aborted || !current) return false
      const project = session.project.peek()
      const root = project.contents.path
      const relative = getRelativePathIfContained(root, path)
      if (!relative) return false
      const ref = project.storage
        ? { kind: 'cloud' as const, id: project.storage.projectId }
        : { kind: 'local' as const, path: root }
      const location = current.location.peek()
      const { publish } = resolveNavigation(
        new URL(location.pathname + location.search, 'https://app.zoo.dev'),
        navigation.peek()
      )
      const href = publish(
        {
          scope: 'file',
          file: { project: ref, path: toWebSafePath(relative) },
        },
        workspace
      )
      const id = workspaceTabId(location.state, location.key)
      void Promise.resolve(
        current.navigate(href, {
          state: id ? workspaceTabHistory(id) : undefined,
        })
      ).catch(reportRejection)
      return true
    }
    function follow(src: string | undefined, href: string) {
      const path = resolveProjectTextLink(
        src,
        href,
        sessions()?.listFiles() ?? []
      )
      return !!path && open(path, 'code')
    }
    return { exports: { open, follow } satisfies ProjectDocumentLinks }
  },
})
