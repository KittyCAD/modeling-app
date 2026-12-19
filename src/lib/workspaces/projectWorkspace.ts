import { projectOrigin } from '@src/lib/projectSession/next/types'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { createArrangement } from '@src/lib/workspaces/layout'
import { PATHS } from '@src/lib/routePaths'
import { computed, effect, untracked } from '@preact/signals-core'
import { toProjectRelativePath } from '@src/lib/paths'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import {
  workspaceHistory,
  workspaceTabHistory,
  workspaceTabId,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { TabBinding } from '@src/lib/workspaces/scope'
import { reportRejection } from '@src/lib/trap'

/** History identifies a Tab locally. A pasted URL selects its resource without carrying that identity. */
export function createProjectWorkspace(
  inputs: Pick<
    ProjectShellInputs,
    | 'router'
    | 'tabs'
    | 'projects'
    | 'navigation'
    | 'editors'
    | 'definitions'
    | 'settings'
    | 'areas'
  >,
  opening: OpenProjectSession
) {
  // Canonicalizing a URL can refresh the project's file list synchronously,
  // before the router publishes its replacement location.
  let published: { key: string; href: string } | undefined
  let displayed: { key: string; tabId: string; editor: Editor } | undefined
  const current = computed(() => {
    const { location: currentLocation, navigate } = inputs.router.value
    const location = currentLocation.value
    const tabs =
      location.pathname.startsWith(PATHS.LOCAL + '/') ||
      location.pathname.startsWith(PATHS.PROJECT + '/')
        ? inputs.tabs.value
        : undefined
    const projects = inputs.projects.value
    const project = opening.project.value
    const root = project.contents.path
    const origin = projectOrigin(project)
    const ref =
      origin.type === 'cloud'
        ? {
            kind: 'cloud' as const,
            id: origin.projectId,
            versionId: project.version?.versionId,
          }
        : {
            kind: 'local' as const,
            path: origin.path,
            versionId: project.version?.versionId,
          }
    const url = new URL(
      location.pathname + location.search,
      'https://app.zoo.dev'
    )
    const { target, publish } = resolveNavigation(url, inputs.navigation.value)
    // A rename changes the tree and Editor together. Only follow that Editor
    // while refreshing the same history entry. A new link owns its own path.
    const previous = displayed?.key === location.key ? displayed : undefined
    const source =
      previous && !previous.editor.signal.aborted
        ? previous.editor.src.value
        : undefined
    const file = tabs
      ? projectRouteFile(target, project, 'refresh', source)
      : undefined
    const resolved = file instanceof Error ? undefined : file
    const filePath = resolved?.relative
    const binding: Exclude<TabBinding, { scope: 'global' }> = filePath
      ? { scope: 'file', file: { project: ref, path: filePath } }
      : { scope: 'project', project: ref }
    const editors = inputs.editors.value
    const initialView = resolved
      ? editors
          .areaGroupsForProject(opening)
          .find((item) => item.editor.src.value === resolved.path)
      : undefined
    const selectedId = tabs?.activeId.value
    const tabId = tabs?.items.value.some(
      (tab) =>
        tab.id === selectedId &&
        tab.scope !== 'global' &&
        tab.opening === opening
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
    const preference: unknown =
      location.state?.automaticWorkspace === target.workspace
        ? location.state?.preferredWorkspace
        : target.workspace
    const requested = typeof preference === 'string' ? preference : undefined
    const { workspace, options } = workspaceChoices(
      inputs.definitions.value,
      context,
      requested,
      tabs?.retainedDefinition(
        tabId,
        requested ?? target.workspace ?? undefined,
        filePath
      )
    )
    const arrangement =
      tabId && workspace
        ? tabs?.arrangement(tabId, workspace.id, () => {
            const configs =
              inputs.settings.value.current.value.layout.configs.currentSignal
                .value
            const saved =
              configs['project-shell-default']?.layout ??
              configs.default?.layout
            return createArrangement(
              workspace,
              workspace.id === 'modeling' ? saved : undefined,
              undefined,
              () => inputs.areas.value
            )
          })
        : undefined
    const href = publish(binding, workspace?.id)

    const base = new URL(publish({ scope: 'project', project: ref }), url)
      .pathname
    const onProjectRoute =
      (url.searchParams.get('version') ?? undefined) === ref.versionId &&
      (location.pathname === base ||
        decodeURI(location.pathname) === decodeURI(base))
    function synchronize() {
      if (
        !tabs ||
        !workspace ||
        opening.signal.aborted ||
        projects.currentSession.peek() !== opening
      )
        return
      if (!onProjectRoute) return
      const active = tabs.items
        .peek()
        .find((item) => item.id === tabs.activeId.peek())
      const current =
        workspaceTabId(location.state, location.key) ??
        previous?.tabId ??
        (active?.scope !== 'global' &&
        active?.opening === opening &&
        active.file === filePath
          ? active.id
          : undefined)
      tabs.visitProject(
        binding,
        opening,
        projects.retain,
        workspace.id,
        current,
        publish,
        requested
      )
      const id = tabs.activeId.peek()
      if (!id) return
      displayed = initialView
        ? { key: location.key, tabId: id, editor: initialView.editor }
        : undefined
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
      if (merged.toString() === location.search.slice(1)) {
        published = undefined
        return
      }
      if (published?.key === location.key && published.href === href) return
      published = { key: location.key, href }

      void Promise.resolve(
        navigate(
          { ...location, search: '?' + merged.toString() },
          {
            replace: true,
            state: {
              ...location.state,
              ...workspaceHistory(id, workspace.id, requested),
            },
          }
        )
      ).catch(reportRejection)
    }
    return {
      root,
      ref,
      publish,
      navigate,
      synchronize,
      selection: {
        tabs,
        tabId,
        view,
        workspace,
        arrangement,
        options,
        select: (id: string) =>
          navigate(publish(binding, id), {
            replace: !onProjectRoute,
            state: workspaceTabHistory(tabId ?? ''),
          }),
      },
    }
  })
  // The file tree keeps this callback across project refreshes. Resolve the
  // destination from the current route at click time, including after approval.
  function openFile(path: string, newTab = false) {
    const {
      root,
      ref,
      navigate,
      publish,
      selection: { tabs, tabId },
    } = current.peek()
    const relative = toProjectRelativePath(root, path)
    const preferred = newTab
      ? undefined
      : tabs?.items
          .peek()
          .find((tab) => tab.id === tabId && tab.scope !== 'global')?.preferred
    void Promise.resolve(
      navigate(
        publish(
          { scope: 'file', file: { project: ref, path: relative } },
          preferred
        ),
        {
          state: newTab
            ? newWorkspaceTabHistory
            : workspaceTabHistory(tabId ?? ''),
        }
      )
    ).catch(reportRejection)
  }
  return {
    selection: computed(() => ({ ...current.value.selection, openFile })),
    connect() {
      const stop = effect(() => untracked(current.value.synchronize))
      const disconnect = effect(() =>
        inputs.tabs.value?.connectSelection(() => {
          const { tabId, workspace, arrangement, options, select } =
            current.value.selection
          if (tabId && workspace && arrangement)
            return { tabId, workspace, arrangement, options, select, openFile }
        })
      )
      return () => {
        disconnect()
        stop()
      }
    },
  }
}
export type ProjectWorkspaceSelection = ReturnType<
  typeof createProjectWorkspace
>['selection']['value']
