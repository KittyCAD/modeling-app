import { useSignals } from '@preact/signals-react/runtime'
import { useIsOffline } from '@src/hooks/network/useIsOffline'
import { useProjectStatus } from '@src/hooks/useProjectStatus'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { PATHS } from '@src/lib/navigation/paths'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  PublishControl,
  type PublishControlProps,
} from '@src/lib/publishing/PublishControl'
import { createProjectSessionPublicationWorkflow } from '@src/lib/publishing/projectSessionWorkflow'
import { createPublicationArchiveValidator } from '@src/lib/publishing/validateProjectArchive'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { KeymapService } from '@src/registry/contracts/keymap'
import {
  MARKDOWN_EDITOR_FOCUSED_KEYMAP_SCOPE,
  type MarkdownEditorService,
} from '@src/registry/contracts/markdownEditor'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { useMemo } from 'react'

export function ProjectSessionPublishButton({
  session,
  hasValidModel,
  cloud,
  editors,
  saving,
  fileOperations,
  updateMetadata,
  navigate,
  wasm,
  token,
  username,
  isCheckingUser,
  isCurrent,
  keymap,
  markdownEditor,
  onOpenAccount,
  drafts,
}: Pick<PublishControlProps, 'onOpenAccount' | 'drafts'> & {
  hasValidModel: boolean
  session: OpenProjectSession
  cloud: CloudStorageService
  editors: Pick<EditorsService, 'editors'>
  saving: Pick<EditorSave, 'state' | 'save' | 'adopt'>
  fileOperations: FileOperationsRegistryService
  updateMetadata: ProjectSessionService['updateMetadata']
  navigate: RouterRegistryService['navigate']
  wasm: Promise<ModuleType> | undefined
  token: string
  username?: string
  isCheckingUser: boolean
  isCurrent: () => boolean
  keymap?: Pick<KeymapService, 'focusScope'>
  markdownEditor?: MarkdownEditorService
}) {
  useSignals()
  const project = session.project.value
  const offline = useIsOffline()
  const remote = cloud.projects.value.find(
    (item) => item.id === project.storage?.projectId
  )
  const fetchedStatus = useProjectStatus(
    cloud,
    remote?.publication_status ? undefined : project.storage?.projectId,
    token
  )
  const status = remote?.publication_status
    ? {
        publicationStatus: remote.publication_status,
        feedback: remote.publication?.feedback ?? undefined,
      }
    : fetchedStatus
  const workflow = useMemo(
    () =>
      createProjectSessionPublicationWorkflow({
        session,
        editors,
        saving,
        cloud,
        fileOperations,
        token,
        isCurrent,
        updateMetadata,
        openCloudProject: async (id) => {
          await navigate(`${PATHS.PROJECT}/${encodeURIComponent(id)}`)
        },
        validate: wasm
          ? createPublicationArchiveValidator(wasm)
          : async () => new Error('The KCL parser is unavailable.'),
      }),
    [
      session,
      editors,
      saving,
      cloud,
      fileOperations,
      token,
      isCurrent,
      updateMetadata,
      navigate,
      wasm,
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
      draftKey={JSON.stringify([username, project.contents.path])}
      disabled={
        !hasValidModel ||
        !wasm ||
        offline ||
        session.signal.aborted ||
        !project.metadata.readWriteAccess
      }
      token={token}
      username={username}
      isCheckingUser={isCheckingUser}
      willCloneProjectToCloud={!project.storage}
      onOpenAccount={onOpenAccount}
      drafts={drafts}
      projectStatus={status}
      markdownEditorKeymap={markdownEditorKeymap}
    />
  )
}
