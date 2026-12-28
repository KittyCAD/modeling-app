import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { reportRejection } from '@src/lib/trap'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { ProjectSessionPublishButton } from '@src/lib/publishing/ProjectSessionPublishButton'
import { PublishButton } from '@src/lib/publishing/PublishButton'
import type { PublishDrafts } from '@src/lib/publishing/PublishControl'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  homeProjectActionsService,
} from '@src/lib/homeProjects/registry/contract'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import { keymapService } from '@src/registry/contracts/keymap'
import { markdownEditorService } from '@src/registry/contracts/markdownEditor'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/lib/navigation/registry/contract'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, useCallback, useContext } from 'react'

const publishHeader = factory({
  key: 'publishing.header',
  dependencies: {
    session: observeService(projectSession),
    nextSession: observeService(projectSessionService),
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
    router: observeService(routerService),
    wasm: observe(wasmPromiseFacet),
    auth: observeService(authService),
    cloud: observeService(cloudStorageService),
    files: observeService(fileOperationsService),
    homeActions: observeService(homeProjectActionsService),
    homeEntries: observe(projectCatalogEntriesFacet),
    keymap: observeService(keymapService),
    markdown: observeService(markdownEditorService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({
    session,
    nextSession,
    editors,
    saving,
    router,
    wasm,
    auth,
    cloud,
    files,
    homeActions,
    homeEntries,
    keymap,
    markdown,
    tabs,
  }) => {
    const drafts: PublishDrafts = signal({})
    const onOpenAccount = () => {
      void tabs
        .required()
        .openGlobal('account', 'account.profile')
        .catch(reportRejection)
    }
    function LegacyPublishHeaderItem() {
      useSignals()
      const project = session.current.value?.project.value
      const editor = project?.executingEditor.value
      const account = auth.current.value
      const cloudStorage = cloud.current.value
      const fileOperations = files.current.value
      const token = account?.token.value
      const path = project?.projectIORefSignal.value.path
      const isCurrent = useCallback(
        () =>
          !!project &&
          session.current.value?.project.peek() === project &&
          project.executingEditor.peek() === editor &&
          project.projectIORefSignal.peek().path === path &&
          auth.current.value === account &&
          account?.token.peek() === token,
        [project, editor, path, account, token]
      )
      if (!project || !editor || !account || !cloudStorage || !fileOperations)
        return null
      return createElement(PublishButton, {
        key: editor.path,
        project: project.projectIORefSignal.value,
        editor,
        token: token ?? '',
        isCurrent,
        username: account.user.value?.username,
        isCheckingUser:
          account.state.value.matches('checkIfLoggedIn') && !!token,
        cloudStorage,
        fileOperations,
        homeActions: homeActions.current.value,
        homeEntries: homeEntries.value,
        keymap: keymap.current.value,
        markdownEditor: markdown.current.value,
        onOpenAccount,
        drafts,
      })
    }

    function ProjectPublishHeaderItem() {
      useSignals()
      const header = useContext(ProjectHeaderSessionContext)
      const opening = header?.session
      const projects = nextSession.current.value
      const account = auth.current.value
      const token = account?.token.value
      const cloudStorage = cloud.current.value
      const documents = editors.current.value
      const save = saving.current.value
      const fileOperations = files.current.value
      const routing = router.current.value
      const isCurrent = useCallback(
        () =>
          nextSession.current.value === projects &&
          projects?.currentSession.peek() === opening &&
          auth.current.value === account &&
          account?.token.peek() === token &&
          cloud.current.value === cloudStorage &&
          editors.current.value === documents &&
          saving.current.value === save &&
          files.current.value === fileOperations &&
          router.current.value === routing,
        [
          projects,
          opening,
          account,
          token,
          cloudStorage,
          documents,
          save,
          fileOperations,
          routing,
        ]
      )
      if (
        !opening ||
        opening.signal.aborted ||
        opening.project.value.version ||
        projects?.currentSession.value !== opening ||
        !account ||
        !cloudStorage ||
        !documents ||
        !save ||
        !fileOperations ||
        !routing
      )
        return null

      return createElement(ProjectSessionPublishButton, {
        hasValidModel: header.hasValidModel.value,
        session: opening,
        cloud: cloudStorage,
        editors: documents,
        saving: save,
        fileOperations,
        updateMetadata: projects.updateMetadata,
        navigate: routing.navigate,
        wasm: wasm.value,
        token: token ?? '',
        username: account.user.value?.username,
        isCheckingUser:
          account.state.value.matches('checkIfLoggedIn') && !!token,
        isCurrent,
        keymap: keymap.current.value,
        markdownEditor: markdown.current.value,
        onOpenAccount,
        drafts,
      })
    }

    function PublishHeaderItem() {
      const opening = useContext(ProjectHeaderSessionContext)?.session
      return opening
        ? createElement(ProjectPublishHeaderItem)
        : createElement(LegacyPublishHeaderItem)
    }

    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'publish.open',
          requires: projectHeaderControls,
          workspacePlacement: 'end' as const,
          order: 100,
          Component: PublishHeaderItem,
        })),
      ],
    }
  },
})

export default createZdsPlugin({
  id: 'publish',
  title: 'Publish',
  description: 'Publish project controls.',
  items: [publishHeader],
  defaultSetting: 'core',
})
