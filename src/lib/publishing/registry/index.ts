import { useSignals } from '@preact/signals-react/runtime'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { PublishButton } from '@src/lib/publishing/PublishButton'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import { keymapService } from '@src/registry/contracts/keymap'
import { markdownEditorService } from '@src/registry/contracts/markdownEditor'
import { projectSession } from '@src/registry/contracts/projectSession'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, useCallback } from 'react'

const publishHeader = factory({
  key: 'publishing.header',
  dependencies: {
    session: observeService(projectSession),
    auth: observeService(authService),
    cloud: observeService(cloudStorageService),
    files: observeService(fileOperationsService),
    homeActions: observeService(homeProjectActionsService),
    homeEntries: observe(homeProjectEntriesFacet),
    keymap: observeService(keymapService),
    markdown: observeService(markdownEditorService),
  },
  create: ({
    session,
    auth,
    cloud,
    files,
    homeActions,
    homeEntries,
    keymap,
    markdown,
  }) => {
    function PublishHeaderItem() {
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
      })
    }

    return {
      items: [
        contribute(appHeaderEndItemsFacet, () => ({
          id: 'publish.open',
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
