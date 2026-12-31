import { selectionEntry, shellAddress } from '@src/lib/navigation/selection'
import type { OpenWorkspaceFile } from '@src/lib/workspaces/registry/contract'
import { projectOrigin } from '@src/lib/projectSession/next/types'
import { openNewTab } from '@src/lib/workspaces/tabTransition'
import {
  projectKey,
  saveToProject,
} from '@src/lib/workspaces/projectDefinitions'
import { settingsLink } from '@src/lib/settings/navigation'
import {
  globalWorkspaceOptions,
  matchesWorkspace,
  workspaceChoices,
} from '@src/lib/workspaces/matching'
import { homePreview, newProjectHome } from '@src/lib/workspaces/presets'
import {
  resolveNavigation,
  tabFileTarget,
} from '@src/lib/workspaces/navigation'
import {
  type Arrangement,
  arrangementKey,
  createArrangement,
  leaves,
  type Workspace,
} from '@src/lib/workspaces/layout'
import { PATHS } from '@src/lib/navigation/paths'
import { computed, effect, untracked } from '@preact/signals-core'
import { toProjectRelativePath } from '@src/lib/paths'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import {
  workspaceHistory,
  workspaceTabHistory,
  workspaceTabId,
} from '@src/lib/workspaces/tabs'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { ProjectBinding } from '@src/lib/workspaces/scope'
import { reportRejection } from '@src/lib/trap'

/** History identifies a Tab locally. A pasted URL selects its resource without carrying that identity. */
export function createProjectWorkspace(
  inputs: Pick<
    WorkspaceShellInputs,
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
  let displayed:
    | {
        key: string
        tabId: string
        editor?: Editor
        arrangement?: Arrangement
        fileLayout?: { workspace: Workspace; options: Workspace[] }
      }
    | undefined
  const current = computed(() => {
    const { selection, navigate } = inputs.router.value
    const location = selectionEntry(selection.value)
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
    const {
      target,
      problem,
      workspace: requestedWorkspace,
      projectOnly,
      publish,
    } = resolveNavigation(url, tabs ? inputs.navigation.value : undefined)
    // A rename changes the tree and Editor together. Only follow that Editor
    // while refreshing the same history entry. A new link owns its own path.
    const previous = displayed?.key === location.key ? displayed : undefined
    const source =
      previous?.editor && !previous.editor.signal.aborted
        ? previous.editor.src.value
        : undefined
    const tabTarget =
      !source && tabs && location.state?.workspaceTabId
        ? tabFileTarget(target, location.state, tabs.items, opening)
        : target
    const file = tabs
      ? projectRouteFile(tabTarget, project, 'refresh', source)
      : undefined
    const resolved = file instanceof Error ? undefined : file
    const filePath = resolved?.relative
    const binding: ProjectBinding = filePath
      ? { scope: 'project', project: ref, file: filePath }
      : { scope: 'project', project: ref, projectOnly }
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
          requestedWorkspace === 'home.preview'
      )
      .map((candidate) =>
        candidate.workspace.id === newProjectHome.id &&
        location.state?.newHomeProject === true
          ? { ...candidate, workspace: newProjectHome }
          : candidate
      )
    // A refresh can select a replacement entrypoint before its editor opens.
    // Retain this tab's layout across the read, without binding the old file.
    const pendingLayout =
      previous &&
      previous.tabId === tabId &&
      resolved &&
      (target.kind !== 'file' || resolved.relative !== target.path) &&
      !view
        ? previous.fileLayout
        : undefined
    let destination = requestedWorkspace
    if (destination === 'design') {
      if (!filePath) destination = 'project'
      else if (pendingLayout) destination = pendingLayout.workspace.id
      else {
        const modeling = candidates.some(
          (candidate) =>
            candidate.workspace.id === 'modeling' &&
            matchesWorkspace(candidate, context)
        )
        destination = modeling ? 'modeling' : 'code'
      }
    }
    const preference: unknown =
      location.state?.automaticWorkspace === requestedWorkspace
        ? location.state?.preferredWorkspace
        : destination
    const requested = typeof preference === 'string' ? preference : undefined
    // A locked placement remains usable even if the newly selected file
    // would ordinarily switch to a different layout.
    const locked =
      tabId &&
      requested &&
      filePath &&
      tabs?.hasFileLocks(tabId, requested, opening)
    const { workspace, options } =
      pendingLayout ??
      workspaceChoices(
        candidates,
        context,
        requested,
        tabs?.retainedDefinition(
          tabId,
          requested ?? requestedWorkspace ?? undefined,
          filePath
        ),
        !!locked
      )
    // Home and Interface already have project layouts in the preview.
    const preview = workspace?.id === 'home.preview'
    const globals = preview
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
    const shell = shellAddress(location.pathname, location.search)
    const ownsEntry =
      shell.project &&
      (url.searchParams.get('version') ?? undefined) === ref.versionId &&
      (shell.base === base || decodeURI(shell.base) === decodeURI(base))
    const onProjectRoute = ownsEntry && !shell.dialog
    function synchronize() {
      if (
        !tabs ||
        !workspace ||
        opening.signal.aborted ||
        projects.currentSession.peek() !== opening
      )
        return
      if (!ownsEntry || problem) return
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
        previous?.tabId ??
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
      // Design uses different arrangements for modeling and text files.
      if (
        id === tabId &&
        displayed?.tabId === id &&
        displayed.editor &&
        initialView &&
        displayed.editor !== initialView.editor &&
        displayed.arrangement &&
        displayed.arrangement !== arrangement
      ) {
        arrangement?.keepCollapsed('files', displayed.arrangement.get())
      }
      displayed = {
        arrangement,
        key: location.key,
        tabId: id,
        editor: initialView?.editor,
        fileLayout: initialView ? { workspace, options } : pendingLayout,
      }
      if (initialView) {
        const failure = tabs.bindPresentation(id, initialView, editors)
        if (failure) reportRejection(failure)
      }
      // A direct dialog link selects the underlying tab. The dialog owns its address.
      if (shell.dialog) return
      const merged = new URLSearchParams(location.search)
      const canonical = new URL(href, 'https://app.zoo.dev').searchParams
      for (const key of ['file', 'workspace', 'scope']) {
        const value = canonical.get(key)
        if (value) merged.set(key, value)
        else merged.delete(key)
      }
      // Preserving a busy or unsaved Home preview can allocate a different
      // tab even when there is no entrypoint to add to the URL.
      const movedPreview =
        workspace.id === 'home.preview' &&
        location.state?.workspaceTabId !== undefined &&
        location.state.workspaceTabId !== id
      if (
        !movedPreview &&
        merged.toString() === location.search.slice(1) &&
        !location.state?.replaceProject
      ) {
        published = undefined
        return
      }
      if (published?.key === location.key && published.href === href) return
      const update = { key: location.key, href }
      published = update

      void Promise.resolve(
        navigate(
          { ...location, search: '?' + merged.toString() },
          {
            replace: true,
            refreshIf: () =>
              published === update &&
              selection.peek().key === location.key &&
              projects.currentSession.peek() === opening &&
              !opening.signal.aborted,
            state: {
              ...location.state,
              replaceProject: undefined,
              ...workspaceHistory(id, workspace.id, requested),
            },
          }
        )
      ).catch(reportRejection)
    }
    // A same-tab file change needs the same Home layout as a workspace switch.
    const tabHistory = {
      ...workspaceTabHistory(tabId ?? ''),
      newHomeProject: location.state?.newHomeProject,
    }
    return {
      root,
      ref,
      tabHistory,
      publish,
      navigate,
      synchronize,
      shared,
      selection: {
        navigationProblem: problem,
        entryKey: ownsEntry && !problem ? location.key : undefined,
        tabs,
        tabId,
        view,
        fileAreas: context.available,
        workspace,
        arrangement,
        options: [...options, ...globalWorkspaceOptions(globals)],
        settings: settingsLink(location, { tab: 'user', target: 'workspaces' }),
        projectProblem: tabs?.projectProblem?.value,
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
          tabs?.beginVisit()
          const destination = globals.some((item) => item.workspace.id === id)
            ? PATHS.HOME + '?workspace=' + encodeURIComponent(id)
            : publish(binding, id)
          return navigate(destination, {
            replace: !onProjectRoute,
            state: {
              ...tabHistory,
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
      tabHistory,
      navigate,
      publish,
      selection: { tabs, tabId, arrangement, workspace },
    } = current.peek()
    const relative = toProjectRelativePath(root, path)
    let preferred: string | undefined
    if (typeof target === 'object') preferred = target.workspace
    else if (!target) {
      preferred = arrangement?.fileLocks.hasLocks(opening)
        ? workspace?.id
        : tabs?.items
            .peek()
            .find((tab) => tab.id === tabId && tab.scope !== 'global')
            ?.preferred
    }
    const destination = publish(
      { scope: 'project', project: ref, file: relative },
      preferred
    )
    if (target === 'newWindow') {
      void window.electron?.openInNewWindow(destination).catch(reportRejection)
      return
    }
    if (target !== 'newTab') tabs?.beginVisit()
    void Promise.resolve(
      target === 'newTab'
        ? openNewTab(tabs, navigate, destination, {
            newWorkspaceTab: 'independent',
          })
        : navigate(destination, { state: tabHistory })
    ).catch(reportRejection)
  }
  return {
    selection: computed(() => ({ ...current.value.selection, openFile })),
    connect() {
      const stop = effect(() => untracked(current.value.synchronize))
      // The chat-only starting arrangement joins the shared layout once
      // Modeling is placed. Never publish a partially arranged layout.
      const stopStartingLayout = effect(() => {
        const {
          shared,
          selection: { arrangement, workspace },
        } = current.value
        if (
          workspace !== newProjectHome ||
          !shared ||
          !arrangement ||
          arrangement === shared ||
          arrangement.arranging.value
        )
          return
        const layout = arrangement.get()
        if (!leaves(layout).some((item) => item.areaId === 'kcl.modeling'))
          return
        untracked(() => {
          if (shared.get() !== layout) shared.set(layout)
        })
      })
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
              entryKey: current.value.selection.entryKey,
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
        stopStartingLayout()
        stop()
      }
    },
  }
}
export type ProjectWorkspaceSelection = ReturnType<
  typeof createProjectWorkspace
>['selection']['value']
