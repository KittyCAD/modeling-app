import { useSignals } from '@preact/signals-react/runtime'
import { useProjectStatus } from '@src/hooks/useProjectStatus'
import type { KclManager } from '@src/lang/KclManager'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Project } from '@src/lib/project'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { createLegacyPublicationWorkflow } from '@src/lib/publishing/legacyWorkflow'
import {
  PublishControl,
  type PublishControlProps,
} from '@src/lib/publishing/PublishControl'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { KeymapService } from '@src/registry/contracts/keymap'
import {
  MARKDOWN_EDITOR_FOCUSED_KEYMAP_SCOPE,
  type MarkdownEditorService,
} from '@src/registry/contracts/markdownEditor'
import { memo, useMemo } from 'react'

// eslint-disable-next-line zds/no-react-router-hooks -- The legacy route owns navigation after making a cloud copy.
import { useNavigate } from 'react-router-dom'

export interface PublishButtonProps
  extends Pick<PublishControlProps, 'onOpenAccount' | 'drafts'> {
  project: Project
  isCurrent: () => boolean
  editor: Pick<
    KclManager,
    | 'astSignal'
    | 'isAstBodyEmpty'
    | 'hasErrors'
    | 'wasmInstancePromise'
    | 'writeToFile'
    | 'path'
    | 'code'
  >
  token: string
  username?: string
  isCheckingUser: boolean
  cloudStorage: Pick<
    CloudStorageService,
    | 'getProjectStatus'
    | 'getCurrentProjectPublicationDetails'
    | 'idFor'
    | 'publishCurrentProject'
  >
  fileOperations: FileOperationsRegistryService
  homeActions?: Pick<
    HomeProjectActionsService,
    | 'getDuplicateToLibraryTargets'
    | 'duplicateToLibrary'
    | 'canRename'
    | 'rename'
  >
  homeEntries: readonly HomeProjectEntry[]
  keymap?: Pick<KeymapService, 'focusScope'>
  markdownEditor?: MarkdownEditorService
}

export const PublishButton = memo(function PublishButton({
  project,
  editor,
  isCurrent,
  token,
  username,
  isCheckingUser,
  cloudStorage,
  fileOperations,
  homeActions,
  homeEntries,
  keymap,
  markdownEditor,
  onOpenAccount,
  drafts,
}: PublishButtonProps) {
  useSignals()
  const navigate = useNavigate()
  const status = useProjectStatus(cloudStorage, project.cloudProjectId, token)
  const willCloneProjectToCloud =
    project.libraryType !== CLOUD_PROJECT_LIBRARY_TYPE
  const workflow = useMemo(
    () =>
      createLegacyPublicationWorkflow({
        project,
        kclManager: editor,
        isCurrent,
        token,
        fileOperations,
        cloud: cloudStorage,
        actions: homeActions,
        getEntries: () => homeEntries,
        navigate,
        willCloneProjectToCloud,
      }),
    [
      project,
      editor,
      isCurrent,
      token,
      fileOperations,
      cloudStorage,
      homeActions,
      homeEntries,
      navigate,
      willCloneProjectToCloud,
    ]
  )
  const markdownEditorKeymap = useMemo(
    () =>
      keymap && markdownEditor
        ? {
            focusScope: keymap.focusScope(MARKDOWN_EDITOR_FOCUSED_KEYMAP_SCOPE),
            registerActions: markdownEditor.registerActiveEditor,
          }
        : undefined,
    [keymap, markdownEditor]
  )
  return (
    <PublishControl
      workflow={workflow}
      draftKey={JSON.stringify([username, project.path])}
      disabled={
        editor.isAstBodyEmpty(editor.astSignal.value) || editor.hasErrors()
      }
      token={token}
      username={username}
      isCheckingUser={isCheckingUser}
      willCloneProjectToCloud={willCloneProjectToCloud}
      onOpenAccount={onOpenAccount}
      drafts={drafts}
      projectStatus={status}
      markdownEditorKeymap={markdownEditorKeymap}
    />
  )
})
