import type { OpenWorkspaceFile } from '@src/lib/workspaces/registry/contract'
import { projectOrigin } from '@src/lib/projectSession/next/types'
import { openNewTab, transitionTab } from '@src/lib/workspaces/tabTransition'
import {
  saveToProject,
  projectKey,
} from '@src/lib/workspaces/projectDefinitions'
import { workspaceSettingsHref } from '@src/lib/workspaces/WorkspacePicker'
import {
  globalWorkspaceOptions,
  matchesWorkspace,
} from '@src/lib/workspaces/matching'
import { newProjectHome, homePreview } from '@src/lib/workspaces/presets'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import {
  createArrangement,
  arrangementKey,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { PATHS } from '@src/lib/routePaths'
import { computed, effect, untracked } from '@preact/signals-core'
import { toProjectRelativePath } from '@src/lib/paths'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectShellInputs } from '@src/lib/projectSession/next/shellInputs'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import {
  historyForTab,
  isReusableProjectTab,
  workspaceHistory,
  workspaceIdForTab,
  workspaceTabHistory,
  workspaceTabId,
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
    | 'storage'
  >,
  opening: OpenProjectSession
) {
  // Canonicalizing a URL can refresh the project's file list synchronously,
  // before the router publishes its replacement location.
  let published: { key: string; href: string } | undefined
  let displayed: { key: string; tabId: string; editor?: Editor } | undefined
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
    const route = resolveNavigation(url, inputs.navigation.value)
    const { target } = route
    const job = url.searchParams.get('job')
    const publish: typeof route.publish = (next, id) => {
      const href = route.publish(next, id)
      if (!job || id !== 'manufacture' || target.workspace !== id) return href
      if (next.scope !== 'file' || !href.startsWith(url.pathname + '?'))
        return href
      return href + '&job=' + encodeURIComponent(job)
    }
    // A rename changes the tree and Editor together. Only follow that Editor
    // while refreshing the same history entry. A new link owns its own path.
    const previous = displayed?.key === location.key ? displayed : undefined
    const source =
      previous?.editor && !previous.editor.signal.aborted
        ? previous.editor.src.value
        : undefined
    const file = tabs
      ? projectRouteFile(target, project, 'refresh', source)
      : undefined
    const resolved = file instanceof Error ? undefined : file
    const filePath = resolved?.relative
    const binding: Exclude<TabBinding, { scope: 'global' }> = filePath
      ? { scope: 'file', file: { project: ref, path: filePath } }
      : { scope: 'project', project: ref, projectOnly: target.projectOnly }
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
      available: view ? editors.areaState(view).value.available : undefined,
      ...view?.editor.classification.value,
    }
    const candidates = inputs.definitions.value
      .filter(
        (candidate) =>
          candidate.workspace.id !== 'home.preview' ||
          target.workspace === 'home.preview'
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
          : candidates.some(
                (candidate) =>
                  candidate.workspace.id === 'modeling' &&
                  matchesWorkspace(candidate, context)
              )
            ? 'modeling'
            : 'code'
        : target.workspace
    const preference: unknown =
      location.state?.automaticWorkspace === target.workspace
        ? location.state?.preferredWorkspace
        : destination
    const requested = typeof preference === 'string' ? preference : undefined
    // A locked placement remains usable even if the newly selected file
    // would ordinarily switch to a different file Workspace.
    const locked =
      tabId &&
      requested &&
      binding.scope === 'file' &&
      tabs?.hasFileLocks(tabId, requested, opening)
    const { workspace, options } = workspaceChoices(
      candidates,
      context,
      requested,
      tabs?.retainedDefinition(
        tabId,
        requested ?? target.workspace ?? undefined,
        filePath
      ),
      !!locked
    )
    // Home and Interface already have file-scoped choices in the preview.
    const globals =
      workspace?.id === 'home.preview'
        ? inputs.definitions.value.filter(
            (candidate) =>
              matchesWorkspace(candidate, { tab: { scope: 'global' } }) &&
              !options.some(
                (item) =>
                  item.id === candidate.workspace.id ||
                  item.globalId === candidate.workspace.id
              ) &&
              candidate.workspace.id !== 'api'
          )
        : []
    const definition = workspace === newProjectHome ? homePreview : workspace
    const namespace = definition?.id.startsWith('shared.')
      ? projectKey(opening)
      : undefined
    const shared =
      tabId && definition
        ? tabs?.arrangement(
            tabId,
            arrangementKey(definition, namespace),
            () => {
              const configs =
                inputs.settings.value.current.value.layout.configs.currentSignal
                  .value
              const saved =
                configs['project-shell-default']?.layout ??
                configs.default?.layout
              return createArrangement(
                definition,
                definition.id === 'modeling' ? saved : undefined,
                definition.id === homePreview.id
                  ? {
                      getItem: (key) => window.localStorage.getItem(key),
                      setItem: () => {},
                    }
                  : undefined,
                () => inputs.areas.value,
                namespace
              )
            }
          )
        : undefined
    // A new project starts with just the chat. Keep that temporary view out
    // of saved layouts until the user or Zookeeper opens Modeling.
    const arrangement =
      workspace === newProjectHome && tabId
        ? tabs?.arrangement(tabId, 'home.starting', () =>
            createArrangement(
              newProjectHome,
              undefined,
              {
                getItem: () => null,
                setItem: () => {},
              },
              () => inputs.areas.value
            )
          )
        : shared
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
      // Close can remove the tab before React publishes the replacement route.
      // Do not recreate it while synchronizing the outgoing history entry.
      if (
        previous &&
        !tabs.items.peek().some((tab) => tab.id === previous.tabId)
      )
        return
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
        requested,
        {
          replaceProject: location.state?.replaceProject === true,
          source: initialView?.editor.src,
        }
      )
      const id = tabs.activeId.peek()
      if (!id) return
      displayed = { key: location.key, tabId: id, editor: initialView?.editor }
      if (initialView) {
        const failure = tabs.bindPresentation(id, initialView, editors)
        if (failure) reportRejection(failure)
      }
      const merged = new URLSearchParams(location.search)
      const canonical = new URL(href, 'https://app.zoo.dev').searchParams
      for (const key of ['file', 'workspace', 'scope']) {
        const value = canonical.get(key)
        if (value) merged.set(key, value)
        else merged.delete(key)
      }
      // Replacing only history state makes React Router reload the same URL on dialog close.
      if (
        merged.toString() === location.search.slice(1) &&
        !location.state?.replaceProject
      ) {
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
              replaceProject: undefined,
              ...workspaceHistory(id, workspace.id, requested),
            },
          }
        )
      ).catch(reportRejection)
    }
    function openDesign(source: string) {
      // A locked Modeling Area can display a different file from the route.
      const path = toProjectRelativePath(root, source)
      const items = tabs?.items.peek() ?? []
      const existing = items.find(
        (tab) =>
          tab.scope === 'file' &&
          tab.opening === opening &&
          tab.file === path &&
          workspaceIdForTab(tab) === 'modeling'
      )
      if (existing)
        return transitionTab(tabs, existing, () =>
          navigate(existing.href, { state: historyForTab(existing) })
        )
      // A regular project open could replace a different file or workspace.
      const occupied = items.some((tab) => isReusableProjectTab(tab, opening))
      return openNewTab(
        tabs,
        navigate,
        publish({ scope: 'file', file: { project: ref, path } }, 'modeling'),
        occupied ? { newWorkspaceTab: 'file' } : undefined
      )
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
        fileAreas: context.available,
        workspace,
        arrangement,
        shared,
        options: [...options, ...globalWorkspaceOptions(globals)],
        settingsHref: workspaceSettingsHref(location),
        projectProblem: tabs?.projectProblem?.value,
        openDesign:
          // The scene can be locked to a model while the selected file is text.
          workspace?.id === 'home.preview' &&
          candidates.some(({ workspace }) => workspace.id === 'modeling')
            ? openDesign
            : undefined,
        share: project.metadata.readWriteAccess
          ? (item: Workspace) =>
              saveToProject(
                opening,
                projects,
                inputs.storage.value
                  .map((resolve) => resolve(root))
                  .find(Boolean),
                item
              )
          : undefined,

        select: (id: string, areaId?: string) => {
          const destination = globals.some((item) => item.workspace.id === id)
            ? PATHS.HOME + '?workspace=' + encodeURIComponent(id)
            : publish(binding, id)
          return navigate(destination, {
            replace: !onProjectRoute,
            state: {
              ...workspaceTabHistory(tabId ?? ''),
              newHomeProject: location.state?.newHomeProject,
              ...(areaId &&
                tabs && { revealArea: tabs.requestArea(destination, areaId) }),
            },
          })
        },
      },
    }
  })
  // The file tree keeps this callback across project refreshes. Resolve the
  // destination from the current route at click time, including after approval.
  const openFile: OpenWorkspaceFile = (path, target) => {
    const {
      root,
      ref,
      navigate,
      publish,
      selection: { tabs, tabId, arrangement, workspace },
    } = current.peek()
    const relative = toProjectRelativePath(root, path)
    const preferred = target
      ? undefined
      : arrangement?.fileLocks.hasLocks(opening)
        ? workspace?.id
        : tabs?.items
            .peek()
            .find((tab) => tab.id === tabId && tab.scope !== 'global')
            ?.preferred
    const destination = publish(
      { scope: 'file', file: { project: ref, path: relative } },
      preferred
    )
    if (target === 'newWindow') {
      void window.electron?.openInNewWindow(destination).catch(reportRejection)
      return
    }
    void Promise.resolve(
      target === 'newTab'
        ? openNewTab(tabs, navigate, destination, { newWorkspaceTab: 'file' })
        : navigate(destination, { state: workspaceTabHistory(tabId ?? '') })
    ).catch(reportRejection)
  }
  return {
    selection: computed(() => ({ ...current.value.selection, openFile })),
    connect() {
      const stop = effect(() => untracked(current.value.synchronize))
      const disconnect = effect(() =>
        inputs.tabs.value?.connectSelection(() => {
          const {
            tabId,
            workspace,
            arrangement,
            options,
            select,
            share,
            projectProblem,
            fileAreas,
          } = current.value.selection
          if (tabId && workspace && arrangement)
            return {
              tabId,
              workspace,
              arrangement,
              options,
              select,
              projectHref: (id?: string) => {
                const { publish, ref } = current.value
                return publish(
                  { scope: 'project', project: ref, projectOnly: true },
                  id
                )
              },
              openFile,
              fileAreas,
              share,
              projectProblem,
            }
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
