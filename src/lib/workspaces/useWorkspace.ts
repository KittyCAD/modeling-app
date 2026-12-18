import { openNewTab } from '@src/lib/workspaces/tabTransition'

import { newProjectHome } from '@src/lib/workspaces/presets'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { workspaceSettingsHref } from '@src/lib/workspaces/WorkspacePicker'
import { PATHS } from '@src/lib/routePaths'
import { saveToProject } from '@src/lib/workspaces/projectDefinitions'
import type { Workspace } from '@src/lib/workspaces/layout'
import { useLayoutEffect, useCallback, useMemo } from 'react'
import { webSafeJoin } from '@src/lib/pathUtils'
import { useSignals } from '@preact/signals-react/runtime'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import fsZds from '@src/lib/fs-zds'
import {
  globalWorkspaceOptions,
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import { workspaceTabHistory, workspaceTabId } from '@src/lib/workspaces/tabs'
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
  const tabs = inputs.tabs.value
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
  const context = { tab: binding, ...view?.editor.classification.value }
  const options = inputs.workspaces.value
    .filter(
      (candidate) =>
        (candidate.workspace.id !== 'home.preview' ||
          target.workspace === 'home.preview') &&
        matchesWorkspace(candidate, context)
    )
    .map((candidate) =>
      candidate.workspace.id === newProjectHome.id &&
      location.state?.newHomeProject === true
        ? { ...candidate, workspace: newProjectHome }
        : candidate
    )
  const destination =
    target.workspace === 'design'
      ? binding.scope === 'project'
        ? 'project'
        : options.some(({ workspace }) => workspace.id === 'modeling')
          ? 'modeling'
          : 'code'
      : target.workspace
  const requested =
    location.state?.automaticWorkspace === target.workspace
      ? undefined
      : (destination ?? undefined)
  const retained = tabs?.retainedDefinition(tabId, requested)
  if (retained && matchesWorkspace({ workspace: retained }, context))
    options.push({ workspace: retained })
  const workspace = resolveWorkspace(options, context, requested)
  const globals =
    workspace?.id === 'home.preview'
      ? inputs.workspaces.value.filter(
          ({ workspace }) =>
            workspace.defaultScope === 'global' &&
            workspace.id !== 'home.dashboard'
        )
      : []
  const previous = workspaceTabId(location.state, location.key)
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
      const destination = publish(
        { scope: 'file', file: { project: projectRef, path: relative } },
        preferred
      )
      if (newTab) {
        void openNewTab(tabs, navigate, destination).catch(reportRejection)
        return
      }
      void Promise.resolve(
        navigate(destination, { state: workspaceTabHistory(tabId ?? '') })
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
    const current = workspaceTabId(location.state, location.key)
    tabs.visitProject(
      binding,
      opening,
      projects.retain,
      requested ?? workspace.id,
      current,
      publish,
      requested,
      location.state?.replaceProject === true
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
    if (
      merged.toString() !== location.search.slice(1) ||
      previous !== id ||
      location.state?.replaceProject === true ||
      !location.state?.workspaceTabId
    ) {
      void Promise.resolve(
        navigate(
          { ...location, search: '?' + merged.toString() },
          {
            replace: true,
            state: {
              ...location.state,
              workspaceTabId: id,
              replaceProject: undefined,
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
    previous,
    publish,
    requested,
  ])
  return {
    tabs,
    settingsHref: workspaceSettingsHref(location),
    library: tabs?.library,
    projectProblem: tabs?.projectProblem?.value,
    share: project.metadata.readWriteAccess
      ? (item: Workspace) =>
          saveToProject(
            opening,
            projects,
            inputs.storage.value.map((resolve) => resolve(root)).find(Boolean),
            item
          )
      : undefined,
    bindings: inputs.areas,
    tabId,
    view,
    workspace,
    options: [
      ...options.map((item) => item.workspace),
      ...globalWorkspaceOptions(globals),
    ],
    openFile,
    select: (id: string) =>
      navigate(
        globals.some((item) => item.workspace.id === id)
          ? PATHS.HOME + '?workspace=' + encodeURIComponent(id)
          : publish(binding, id),
        {
          replace: location.pathname.endsWith(PATHS.SETTINGS),
          state: {
            ...workspaceTabHistory(tabId ?? ''),
            newHomeProject: location.state?.newHomeProject,
          },
        }
      ),
  }
}
