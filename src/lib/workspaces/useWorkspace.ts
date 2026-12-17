import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { PATHS } from '@src/lib/routePaths'
import { useLayoutEffect, useCallback, useMemo } from 'react'
import { webSafeJoin } from '@src/lib/pathUtils'
import { useSignals } from '@preact/signals-react/runtime'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import fsZds from '@src/lib/fs-zds'
import {
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import {
  workspaceTabHistory,
  workspaceTabId,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { TabBinding } from '@src/lib/workspaces/scope'
import { reportRejection } from '@src/lib/trap'

/** History identifies a Tab locally. A pasted URL selects its resource without carrying that identity. */
export function useWorkspace(
  inputs: Omit<ProjectShellInputs, 'session'>,
  opening: OpenProjectSession
) {
  useSignals()
  const { location: currentLocation, navigate } = inputs.router.value
  const location = currentLocation.value
  const tabs =
    location.pathname.startsWith(PATHS.LOCAL + '/') ||
    location.pathname.startsWith(PATHS.PROJECT + '/')
      ? inputs.tabs.value
      : undefined
  const projects = inputs.projects.value
  const project = opening.project.value
  const ref = useMemo(
    () =>
      project.storage
        ? { kind: 'cloud' as const, id: project.storage.projectId }
        : { kind: 'local' as const, path: project.contents.path },
    [project]
  )
  const url = new URL(
    location.pathname + location.search,
    'https://app.zoo.dev'
  )
  const { target, publish } = resolveNavigation(url, inputs.navigation.value)
  const file = tabs ? projectRouteFile(target, project) : undefined
  const resolved = file instanceof Error ? undefined : file
  const filePath = resolved?.relative
  const binding = useMemo<Exclude<TabBinding, { scope: 'global' }>>(
    () =>
      filePath
        ? { scope: 'file', file: { project: ref, path: filePath } }
        : { scope: 'project', project: ref },
    [filePath, ref]
  )
  const initialView = resolved
    ? inputs.editors.value
        .areaGroupsForProject(opening)
        .find((item) => item.editor.src.value === resolved.path)
    : undefined
  const editors = inputs.editors.value
  const selectedId = tabs?.activeId.value
  const tabId = tabs?.items.value.some(
    (tab) =>
      tab.id === selectedId && tab.scope !== 'global' && tab.opening === opening
  )
    ? selectedId
    : undefined
  const view =
    initialView && tabId
      ? (tabs?.presentation(tabId, initialView.editor.id) ?? initialView)
      : initialView
  const context = {
    tab: binding,
    available: view ? editors.areaState(view).value.available : [],
    ...view?.editor.classification.value,
  }
  const options = inputs.definitions.value.filter((candidate) =>
    matchesWorkspace(candidate, context)
  )
  const requested =
    location.state?.automaticWorkspace === target.workspace
      ? undefined
      : (target.workspace ?? undefined)
  const workspace = resolveWorkspace(options, context, requested)
  const href = publish(binding, requested ?? workspace?.id)

  const base = publish({ scope: 'project', project: ref })
  const root = project.contents.path
  const openFile = useCallback(
    (path: string, newTab = false) => {
      const relative = webSafeJoin(fsZds.relative(root, path).split(fsZds.sep))
      const project = opening.project.peek()
      const projectRef = project.storage
        ? { kind: 'cloud' as const, id: project.storage.projectId }
        : { kind: 'local' as const, path: root }
      const preferred = newTab
        ? undefined
        : tabs?.items
            .peek()
            .find((tab) => tab.id === tabId && tab.scope !== 'global')
            ?.preferred
      void Promise.resolve(
        navigate(
          publish(
            { scope: 'file', file: { project: projectRef, path: relative } },
            preferred
          ),
          {
            state: newTab
              ? newWorkspaceTabHistory
              : workspaceTabHistory(tabId ?? ''),
          }
        )
      ).catch(reportRejection)
    },
    [root, opening, navigate, publish, tabs, tabId]
  )
  useLayoutEffect(() => {
    if (
      !tabs ||
      !workspace ||
      opening.signal.aborted ||
      projects.currentSession.peek() !== opening
    )
      return
    if (
      location.pathname !== base &&
      decodeURI(location.pathname) !== decodeURI(base)
    )
      return
    const active = tabs.items
      .peek()
      .find((item) => item.id === tabs.activeId.peek())
    const current =
      workspaceTabId(location.state, location.key) ??
      (active?.scope !== 'global' &&
      active?.opening === opening &&
      active.file === filePath
        ? active.id
        : undefined)
    tabs.visitProject(
      binding,
      opening,
      projects.retain,
      requested ?? workspace.id,
      current,
      publish,
      requested
    )
    const id = tabs.activeId.peek()
    if (!id) return
    if (initialView) {
      const failure = tabs.bindPresentation(id, initialView, editors)
      if (failure) reportRejection(failure)
    }
    const merged = new URLSearchParams(location.search)
    const canonical = new URL(href, 'https://app.zoo.dev').searchParams
    for (const key of ['file', 'workspace']) {
      const value = canonical.get(key)
      if (value) merged.set(key, value)
      else merged.delete(key)
    }
    // Replacing only history state makes React Router reload the same URL on dialog close.
    if (merged.toString() !== location.search.slice(1)) {
      void Promise.resolve(
        navigate(
          { ...location, search: '?' + merged.toString() },
          {
            replace: true,
            state: {
              ...location.state,
              workspaceTabId: id,
              automaticWorkspace: requested ? undefined : workspace.id,
            },
          }
        )
      ).catch(reportRejection)
    }
  }, [
    tabs,
    opening,
    projects,
    initialView,
    editors,
    location,
    href,
    base,
    workspace,
    binding,
    filePath,
    navigate,
    publish,
    requested,
  ])
  return {
    tabs,
    tabId,
    view,
    workspace,
    options: options.map((item) => item.workspace),
    openFile,
    select: (id: string) =>
      navigate(publish(binding, id), {
        replace: location.pathname.endsWith(PATHS.SETTINGS),
        state: workspaceTabHistory(tabId ?? ''),
      }),
  }
}
