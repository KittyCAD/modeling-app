import { useApp } from '@src/lib/boot'
import { destinationFor } from '@src/lib/home/openWorkspace'
import { partExtension } from '@src/lib/manufacturing/part'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  isHomePreview,
  projectWorkspaceHref,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { transitionTab } from '@src/lib/workspaces/tabTransition'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { routerService } from '@src/registry/contracts/router'

export function projectManufactureWorkspace(file?: string) {
  if (!file) return 'manufacture-project'
  return /\.kcl$/i.test(file) ? 'manufacture-kcl' : 'manufacture-file'
}

export function projectPartHref(opening: OpenProjectSession, file: string) {
  const { storage, contents } = opening.project.peek()
  return projectWorkspaceHref(
    {
      scope: 'file',
      file: {
        path: file,
        project: storage
          ? { kind: 'cloud', id: storage.projectId }
          : { kind: 'local', path: contents.path },
      },
    },
    projectManufactureWorkspace(file)
  )
}

export function useManufactureHandoff() {
  const { registry } = useApp()
  const state = registry.optional(factoryService)?.value
  const account = state && 'account' in state ? state.account : undefined
  const workspace = destinationFor(
    'Manufacture',
    registry.observe(workspaceDefinitionsFacet).value
  )

  function open(target: 'request' | 'history' | { job: string }) {
    const tabs = registry.optional(workspaceTabsService)
    const tab = tabs?.items
      .peek()
      .find((item) => item.id === tabs.activeId.peek())
    const { navigate } = registry.required(routerService)
    const params = new URLSearchParams()
    if (target === 'request') params.set('action', 'new-job')
    else if (target === 'history') params.set('action', 'recent-jobs')
    else params.set('job', target.job)

    // Keep an open model beside its quote. Home previews still open a global tab.
    if (
      target !== 'request' &&
      tab?.scope === 'file' &&
      tab.file &&
      partExtension.test(tab.file) &&
      !isHomePreview(tab)
    ) {
      if (tab.opening.signal.aborted) return
      const href = projectPartHref(tab.opening, tab.file)
      void Promise.resolve(
        navigate(href + '&' + params.toString(), {
          state: workspaceTabHistory(tab.id),
        })
      ).catch(reportRejection)
      return
    }

    if (!workspace) return
    const search = new URLSearchParams({ workspace })
    params.forEach((value, key) => search.set(key, value))
    const href = `${PATHS.HOME}?${search}`
    const areaId = target === 'request' ? 'factory.jobs' : 'manufacturing'
    // A Home job link must reveal its target in a fresh tab.
    const historyState = {
      ...workspaceTabHistory('home:' + crypto.randomUUID()),
      revealArea: { href, areaId },
    }
    void transitionTab(tabs, 'new', () =>
      navigate(href, { state: historyState })
    ).catch(reportRejection)
  }

  return {
    account,
    available: !!workspace,
    start: () => open('request'),
    showJob: (job: string) => open({ job }),
    history: () => open('history'),
  }
}
