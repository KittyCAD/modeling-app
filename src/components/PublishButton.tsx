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
import type { App } from '@src/lib/app'
import {
  cloneOpenedProjectToCloudLibrary,
  updateProjectTitleForPublication,
} from '@src/lib/cloudProjects/cloneOpenedProjectToCloudLibrary'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import fsZds from '@src/lib/fs-zds'
import {
  type PublicationProject,
  type CurrentProjectPublicationDetails,
} from '@src/lib/publishing/publication'
import { CLOUD_PROJECT_LIBRARY_TYPE } from '@src/lib/projectLibraries'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { PATHS } from '@src/lib/paths'
import { err } from '@src/lib/trap'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import { keymapService } from '@src/registry/contracts/keymap'
import {
  MARKDOWN_EDITOR_FOCUSED_KEYMAP_SCOPE,
  markdownEditorService,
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

type PublishButtonProps = {
  app: App
}
export const PublishButton = memo(function PublishButton({
  app,
}: PublishButtonProps) {
  useSignals()
  const project = app.projectSignal.value?.projectIORefSignal.value
  const { kclManager } = app.singletons
  const ast = kclManager.astSignal.value
  return (
    <PublishProjectButton
      app={app}
      project={project}
      cloudId={project?.cloudProjectId}
      isCloud={project?.libraryType === CLOUD_PROJECT_LIBRARY_TYPE}
      source={{
        ready: !kclManager.isAstBodyEmpty(ast) && !kclManager.hasErrors(),
        wasm: kclManager.wasmInstancePromise,
        save: async () => {
          const saved = await kclManager.writeToFile(kclManager.code)
          if (saved instanceof Error) return saved
          return { path: kclManager.path, contents: kclManager.code }
        },
      }}
    />
  )
})

interface PublishSource {
  ready: boolean
  wasm: Promise<ModuleType>
  save: () => Promise<{ path: string; contents: string } | Error>
  signal?: AbortSignal
}

type PublishProjectButtonProps = {
  app: App
  project: PublicationProject | undefined
  cloudId?: string
  isCloud: boolean
  source: PublishSource
  projectLifetime?: AbortSignal
}

export function PublishProjectButton(props: PublishProjectButtonProps) {
  return (
    <Popover className="relative hidden sm:flex">
      {(popover) => <PublishPopoverContent {...props} open={popover.open} />}
    </Popover>
  )
}

function PublishPopoverContent({
  app,
  project,
  cloudId,
  isCloud,
  source,
  projectLifetime,
  open,
}: PublishProjectButtonProps & {
  open: boolean
}) {
  useSignals()
  const { auth } = app
  const navigate = useNavigate()
  const authState = auth.useAuthState()
  const token = auth.useToken()
  const user = auth.useUser()
  const fetchedProjectStatus = useProjectStatus(
    app.registry.required(cloudStorageService),
    cloudId,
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
  const username = user?.username?.trim() || ''
  const isCheckingUser = authState.matches('checkIfLoggedIn') && !!token
  const publishRequiresUsername = !isCheckingUser && !!token && !username
  const accountUrl = withSiteBaseURL('/account')
  const buttonDisabled = !source.ready
  const cloudStorage = app.registry.optional(cloudStorageService)
  const willCloneProjectToCloud = Boolean(cloudStorage && project && !isCloud)
  const projectStatus =
    submittedProjectStatus && submittedProjectStatus.projectId === cloudId
      ? submittedProjectStatus.status
      : fetchedProjectStatus
  const buttonPresentation = getPublishButtonPresentation(projectStatus)
  const keymap = app.registry.optional(keymapService)
  const markdownEditor = app.registry.optional(markdownEditorService)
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
      if (!token || !project) {
        return null
      }
      const wasmInstance = await source.wasm
      const details = await app.registry
        .required(cloudStorageService)
        .getCurrentProjectPublicationDetails({
          fileOperations: app.fileOperations,
          token,
          project,
          wasmInstance,
          remoteProjectId: remoteProjectId ?? cloudId,
        })
      if (err(details)) {
        console.error('Failed to load project publication details', details)
        return null
      }
      return details
    },
    [app.fileOperations, app.registry, cloudId, project, source.wasm, token]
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
      const cancelled = () => projectLifetime?.aborted || source.signal?.aborted
      if (!project || cancelled()) return false
      const wasmInstance = await source.wasm
      if (cancelled()) return false
      const saved = await source.save()
      if (err(saved) || cancelled()) return false
      const publicationTitle = submission.title.trim()
      let publicationProject = project
      let publicationFilePath = saved.path
      let publicationFileContents = saved.contents
      if (willCloneProjectToCloud) {
        const relativeFilePath = fsZds.relative(
          project.path,
          publicationFilePath
        )
        const created = await cloneOpenedProjectToCloudLibrary({
          actions: app.registry.optional(homeProjectActionsService),
          entries: app.registry.get(homeProjectEntriesFacet),
          projectPath: project.path,
          navigate: projectLifetime ? undefined : navigate,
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
          await app.fileOperations.readFile(publicationFilePath)
        )
        publicationProject = {
          ...project,
          title: publicationTitle,
          name: fsZds.basename(created.projectPath),
          path: created.projectPath,
        }
      } else {
        const updatedTitle = await updateProjectTitleForPublication({
          actions: app.registry.optional(homeProjectActionsService),
          entries: app.registry.get(homeProjectEntriesFacet),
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
      if (cancelled()) return false
      let remoteProjectId = cloudId
      if (willCloneProjectToCloud && cloudStorage) {
        remoteProjectId = cloudStorage.idFor(publicationProject.path)
      }
      const published = await app.registry
        .required(cloudStorageService)
        .publishCurrentProject({
          fileOperations: app.fileOperations,
          token,
          project: publicationProject,
          currentFilePath: publicationFilePath,
          currentFileContents: publicationFileContents,
          wasmInstance,
          submission,
          remoteProjectId,
        })
      if (!published) return false
      if (cancelled()) return true
      if (projectLifetime && willCloneProjectToCloud) {
        await navigate(
          `${PATHS.PROJECT}/${encodeURIComponent(published.remoteProjectId)}`
        )
        return true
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
      app,
      cloudStorage,
      cloudId,
      fetchPublicationDetails,
      fetchedProjectStatus,
      navigate,
      project,
      projectLifetime,
      source,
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
