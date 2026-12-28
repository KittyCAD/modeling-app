import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  ProjectHeaderSessionContext,
  projectHeaderControls,
} from '@src/lib/projectSession/next/headerContext'
import { ProjectSessionPublishButton } from '@src/lib/publishing/ProjectSessionPublishButton'
import type { PublishDrafts } from '@src/lib/publishing/PublishControl'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { keymapService } from '@src/registry/contracts/keymap'
import { markdownEditorService } from '@src/registry/contracts/markdownEditor'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { createZdsPlugin } from '@src/lib/settings/registry/createZdsPlugin'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, useCallback, useContext } from 'react'

const publishHeader = factory({
  key: 'publishing.header',
  dependencies: {
    nextSession: observeService(projectSessionService),
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
    router: observeService(routerService),
    wasm: observe(wasmPromiseFacet),
    auth: observeService(authService),
    cloud: observeService(cloudStorageService),
    files: observeService(fileOperationsService),
    keymap: observeService(keymapService),
    markdown: observeService(markdownEditorService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({
    nextSession,
    editors,
    saving,
    router,
    wasm,
    auth,
    cloud,
    files,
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

    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'publish.open',
          requires: projectHeaderControls,
          workspacePlacement: 'end' as const,
          order: 100,
          Component: ProjectPublishHeaderItem,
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
