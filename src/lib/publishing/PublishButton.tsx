import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import { getAquariumStatusBadge } from '@src/components/AquariumStatusBadge'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { PublishDialog } from '@src/components/PublishDialog'
import {
  type ProjectStatus,
  useProjectStatus,
} from '@src/hooks/useProjectStatus'
import type { KclManager } from '@src/lang/KclManager'
import {
  cloneOpenedProjectToCloudLibrary,
  updateProjectTitleForPublication,
} from '@src/lib/cloudProjects/cloneOpenedProjectToCloudLibrary'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import fsZds from '@src/lib/fs-zds'
import type { Project } from '@src/lib/project'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import { type CurrentProjectPublicationDetails } from '@src/lib/publishing/publication'
import { err } from '@src/lib/trap'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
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
import {
  type ComponentProps,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import toast from 'react-hot-toast'

// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: publish workflow navigation (useNavigate).
import { useNavigate } from 'react-router-dom'

export interface PublishButtonProps {
  project: Project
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

export const PublishButton = memo(function PublishButton(
  props: PublishButtonProps
) {
  return (
    <Popover className="relative hidden sm:flex">
      {({ open }) => <PublishPopoverContent {...props} open={open} />}
    </Popover>
  )
})

function PublishPopoverContent({
  project,
  editor,
  open,
  token,
  username,
  isCheckingUser,
  cloudStorage,
  fileOperations,
  homeActions,
  homeEntries,
  keymap,
  markdownEditor,
}: PublishButtonProps & { open: boolean }) {
  useSignals()
  const navigate = useNavigate()
  const kclEmpty = editor.isAstBodyEmpty(editor.astSignal.value)
  const hasKclErrors = editor.hasErrors()
  const fetchedProjectStatus = useProjectStatus(
    cloudStorage,
    project.cloudProjectId,
    token
  )
  const [submittedProjectStatus, setSubmittedProjectStatus] = useState<{
    projectId: string | undefined
    status: ProjectStatus
  } | null>(null)
  const [publicationDetails, setPublicationDetails] =
    useState<CurrentProjectPublicationDetails | null>(null)
  const [isLoadingPublicationDetails, setIsLoadingPublicationDetails] =
    useState(false)
  const publishRequiresUsername =
    !isCheckingUser && !!token && !username?.trim()
  const accountUrl = withSiteBaseURL('/account')
  const buttonDisabled = kclEmpty || hasKclErrors
  const willCloneProjectToCloud =
    project.libraryType !== CLOUD_PROJECT_LIBRARY_TYPE
  const projectStatus =
    submittedProjectStatus &&
    submittedProjectStatus.projectId === project.cloudProjectId
      ? submittedProjectStatus.status
      : fetchedProjectStatus
  const buttonPresentation = getPublishButtonPresentation(projectStatus)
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
  const fetchPublicationDetails = useCallback(
    async (remoteProjectId?: string) => {
      if (!token) {
        return null
      }
      const wasmInstance = await editor.wasmInstancePromise
      const details = await cloudStorage.getCurrentProjectPublicationDetails({
        fileOperations,
        token,
        project,
        wasmInstance,
        remoteProjectId,
      })
      if (err(details)) {
        console.error('Failed to load project publication details', details)
        return null
      }
      return details
    },
    [cloudStorage, fileOperations, editor, project, token]
  )
  useEffect(() => {
    let isCancelled = false
    if (!open) {
      setPublicationDetails(null)
      setIsLoadingPublicationDetails(false)
      return
    }
    setIsLoadingPublicationDetails(true)
    void (async () => {
      const details = await fetchPublicationDetails()
      if (isCancelled) {
        return
      }
      setPublicationDetails(details)
      setIsLoadingPublicationDetails(false)
    })()
    return () => {
      isCancelled = true
    }
  }, [fetchPublicationDetails, open])
  const handlePublish = useCallback<
    Required<ComponentProps<typeof PublishDialog>>['onSubmit']
  >(
    async (submission) => {
      const wasmInstance = await editor.wasmInstancePromise
      const saved = await editor.writeToFile(editor.code)
      if (err(saved)) {
        return false
      }
      const publicationTitle = submission.title.trim()
      let publicationProject = project
      let publicationFilePath = editor.path
      let publicationFileContents = editor.code
      if (willCloneProjectToCloud) {
        const relativeFilePath = fsZds.relative(
          project.path,
          publicationFilePath
        )
        const created = await cloneOpenedProjectToCloudLibrary({
          actions: homeActions,
          entries: homeEntries,
          projectPath: project.path,
          navigate,
          title: publicationTitle,
        })
        if (err(created)) {
          console.error(
            'Project could not be cloned to Personal Cloud',
            created
          )
          toast.error('The project could not be cloned to Personal Cloud.', {
            duration: 5000,
          })
          return false
        }
        publicationFilePath = fsZds.join(created.projectPath, relativeFilePath)
        publicationFileContents = new TextDecoder().decode(
          await fileOperations.readFile(publicationFilePath)
        )
        publicationProject = {
          ...project,
          title: publicationTitle,
          name: fsZds.basename(created.projectPath),
          path: created.projectPath,
          default_file: created.defaultFile,
          libraryPath: fsZds.dirname(created.projectPath),
          libraryType: CLOUD_PROJECT_LIBRARY_TYPE,
        }
      } else {
        const updatedTitle = await updateProjectTitleForPublication({
          actions: homeActions,
          entries: homeEntries,
          projectPath: project.path,
          title: publicationTitle,
        })
        if (err(updatedTitle)) {
          console.error('Failed to update the project title', updatedTitle)
          toast.error('The project title could not be updated.', {
            duration: 5000,
          })
          return false
        }
        publicationProject = {
          ...project,
          title: publicationTitle,
        }
      }
      let remoteProjectId: string | undefined
      if (willCloneProjectToCloud) {
        remoteProjectId = cloudStorage.idFor(publicationProject.path)
      }
      const published = await cloudStorage.publishCurrentProject({
        fileOperations,
        token,
        project: publicationProject,
        currentFilePath: publicationFilePath,
        currentFileContents: publicationFileContents,
        wasmInstance,
        submission,
        remoteProjectId,
      })
      if (!published) {
        return false
      }
      const details = await fetchPublicationDetails(published.remoteProjectId)
      setPublicationDetails(details)
      if (details) {
        setSubmittedProjectStatus({
          projectId: published.remoteProjectId,
          status: {
            publicationStatus: details.publicationStatus,
            feedback:
              details.publicationStatus ===
              fetchedProjectStatus?.publicationStatus
                ? fetchedProjectStatus.feedback
                : undefined,
          },
        })
      }
      return true
    },
    [
      fileOperations,
      homeActions,
      homeEntries,
      cloudStorage,
      fetchPublicationDetails,
      fetchedProjectStatus,
      editor,
      navigate,
      project,
      token,
      willCloneProjectToCloud,
    ]
  )
  return (
    <>
      <Popover.Button
        type="button"
        disabled={buttonDisabled}
        className={`${getProjectHeaderButtonClasses(buttonPresentation.highlight)} disabled:cursor-wait disabled:opacity-70`}
        data-testid="publish-button"
      >
        <CustomIcon
          name={buttonPresentation.icon}
          className="h-5 w-5"
          aria-hidden="true"
          data-testid="publish-button-icon"
          data-icon={buttonPresentation.icon}
        />
        <span className="flex-1">{buttonPresentation.label}</span>
      </Popover.Button>
      {open && (
        <PublishDialog
          onSubmit={handlePublish}
          initialTitle={''}
          publishDisabled={isCheckingUser || publishRequiresUsername}
          publishRequiresUsername={publishRequiresUsername}
          willCloneProjectToCloud={willCloneProjectToCloud}
          accountUrl={accountUrl}
          publicationDetails={publicationDetails}
          isLoadingPublicationDetails={isLoadingPublicationDetails}
          markdownEditorKeymap={markdownEditorKeymap}
          projectStatus={projectStatus}
        />
      )}
    </>
  )
}
const aquariumStatusIcons = {
  private: 'share',
  draft: 'share',
  pending_review: 'eyeOpen',
  published: 'checkmark',
  rejected: 'close',
  deleted: 'share',
  changes_requested: 'triangleExclamation',
} satisfies Record<ProjectStatus['publicationStatus'], CustomIconName>
function getPublishButtonPresentation(projectStatus: ProjectStatus | null): {
  label: string
  icon: CustomIconName
  highlight: boolean
} {
  const aquariumStatus = getAquariumStatusBadge(projectStatus)
  if (!projectStatus || !aquariumStatus) {
    return {
      label: 'Publish',
      icon: 'share',
      highlight: false,
    }
  }
  return {
    label: aquariumStatus.label,
    icon: aquariumStatusIcons[projectStatus.publicationStatus],
    highlight: projectStatus.publicationStatus === 'changes_requested',
  }
}
