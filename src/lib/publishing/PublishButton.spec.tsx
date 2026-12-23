import { getProjectHeaderButtonClasses } from '@src/components/actionButtonStyles'
import type {
  ProjectPublishSubmission,
  PublishedProject,
} from '@src/lib/publishing/publication'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

type PublishDialogTestProps = {
  onSubmit: (
    submission: ProjectPublishSubmission
  ) => Promise<boolean | PublishedProject>
  willCloneProjectToCloud: boolean
}
const mockState = vi.hoisted(() => ({
  useProjectStatus: vi.fn(),
  publishCurrentProject: vi.fn(),
  getCurrentProjectPublicationDetails: vi.fn(),
  writeProjectTitleToProjectToml: vi.fn(),
  publishDialogProps: null as PublishDialogTestProps | null,
}))
vi.mock('@src/hooks/useProjectStatus', () => ({
  useProjectStatus: mockState.useProjectStatus,
}))
vi.mock('@src/lib/publishing/publication', () => ({
  publishCurrentProject: mockState.publishCurrentProject,
  getCurrentProjectPublicationDetails:
    mockState.getCurrentProjectPublicationDetails,
}))
vi.mock('@src/lib/desktop', () => ({
  writeProjectTitleToProjectToml: mockState.writeProjectTitleToProjectToml,
}))
vi.mock('@src/lib/publishing/PublishDialog', () => ({
  PublishDialog: (props: PublishDialogTestProps) => {
    mockState.publishDialogProps = props
    return <div data-testid="publish-dialog" />
  },
}))

import { signal } from '@preact/signals-core'
import type { useProjectStatus as projectStatusHook } from '@src/hooks/useProjectStatus'
import {
  cloudStorageService,
  type CloudStorageService,
} from '@src/lib/cloudProjects/registry/contract'
import type { ZDSProject } from '@src/lib/projectSession'
import publish from '@src/lib/publishing/registry'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import { provide, Registry, slot } from 'plankton'
import type { Project } from '@src/lib/project'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
} from '@src/lib/projectLibraries'
import {
  PublishButton,
  type PublishButtonProps,
} from '@src/lib/publishing/PublishButton'
import type {
  HomeProjectActionsService,
  HomeProjectDuplicateToLibraryTarget,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { MemoryRouter } from 'react-router-dom'

const defaultProject = {
  cloudProjectId: 'remote-123',
  path: '/__zoo_cloud__/remote-123',
} as Project
const localProject = {
  cloudProjectId: 'stale-link',
  path: '/projects/example',
  libraryType: DIRECTORY_PROJECT_LIBRARY_TYPE,
} as Project
const homeProject = {
  localProjectPath: localProject.path,
  name: 'example',
  title: 'Old Example',
} as HomeProjectEntry
const cloudLibraryTarget = {
  library: {
    id: 'personal-cloud',
    type: CLOUD_PROJECT_LIBRARY_TYPE,
  },
} as HomeProjectDuplicateToLibraryTarget
const publishSubmission = {
  title: 'Example',
  description: 'Example project',
  categoryIds: ['robotics'],
}
const fileOperations = {
  readFile: vi
    .fn()
    .mockResolvedValue(new TextEncoder().encode('cloned snapshot')),
}
function publishProps({
  project = defaultProject,
  homeActions,
  writeToFile = vi
    .fn<PublishButtonProps['editor']['writeToFile']>()
    .mockResolvedValue(undefined),
  codeState = { value: '' },
}: {
  project?: Project
  homeActions?: PublishButtonProps['homeActions']
  writeToFile?: PublishButtonProps['editor']['writeToFile']
  codeState?: { value: string }
} = {}): PublishButtonProps {
  return {
    project,
    isCurrent: () => true,
    token: 'token-123',
    username: 'zoonaut',
    isCheckingUser: false,
    fileOperations:
      fileOperations as unknown as PublishButtonProps['fileOperations'],
    homeActions,
    homeEntries: [homeProject],
    cloudStorage: {
      getProjectStatus: vi.fn(),
      publishCurrentProject: mockState.publishCurrentProject,
      getCurrentProjectPublicationDetails:
        mockState.getCurrentProjectPublicationDetails,
      idFor: () => 'remote-123',
      pathFor: (id: string) => `/__zoo_cloud__/${id}`,
    },
    editor: {
      astSignal: signal<PublishButtonProps['editor']['astSignal']['value']>({
        type: 'Program',
        body: [],
        start: 0,
        end: 0,
        moduleId: 0,
        commentStart: 0,
      }),
      isAstBodyEmpty: () => false,
      hasErrors: () => false,
      wasmInstancePromise: Promise.resolve(
        {} as Awaited<PublishButtonProps['editor']['wasmInstancePromise']>
      ),
      path: `${project.path}/main.kcl`,
      get code() {
        return codeState.value
      },
      writeToFile,
    },
  }
}
function renderPublishButton(props = publishProps()) {
  return render(
    <MemoryRouter>
      <PublishButton {...props} />
    </MemoryRouter>
  )
}
async function openPublishDialog(props: PublishButtonProps) {
  renderPublishButton(props)
  fireEvent.click(screen.getByTestId('publish-button'))
  await waitFor(() => expect(mockState.publishDialogProps).not.toBeNull())
  if (!mockState.publishDialogProps) {
    expect.fail('Publish dialog props were not captured.')
  }
  return mockState.publishDialogProps
}
describe('PublishButton', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.useProjectStatus.mockReturnValue(null)
    mockState.publishCurrentProject.mockResolvedValue({
      remoteProjectId: 'remote-published',
    })
    mockState.getCurrentProjectPublicationDetails.mockResolvedValue(null)
    mockState.publishDialogProps = null
  })
  test.each([
    ['pending_review', 'Pending Review', 'eyeOpen'],
    ['published', 'Published', 'checkmark'],
    ['rejected', 'Rejected', 'close'],
  ] as const)(
    'replaces Publish with the neutral %s status',
    (publicationStatus, label, icon) => {
      mockState.useProjectStatus.mockReturnValue({
        publicationStatus,
      })
      renderPublishButton()
      const publishButton = screen.getByTestId('publish-button')
      expect(publishButton).toHaveAccessibleName(label)
      expect(screen.getByTestId('publish-button-icon')).toHaveAttribute(
        'data-icon',
        icon
      )
      expect(publishButton).not.toHaveClass(getProjectHeaderButtonClasses(true))
      expect(mockState.useProjectStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          publishCurrentProject: mockState.publishCurrentProject,
        }),
        'remote-123',
        'token-123'
      )
    }
  )
  test('follows the current project and editor when the session provider is replaced', async () => {
    const registry = new Registry()
    const sessions = slot([])
    const { useProjectStatus } = await vi.importActual<{
      useProjectStatus: typeof projectStatusHook
    }>('@src/hooks/useProjectStatus')
    mockState.useProjectStatus.mockImplementation(useProjectStatus)
    const props = publishProps()
    props.cloudStorage.getProjectStatus = async (id) => ({
      publicationStatus: id === 'next-project' ? 'pending_review' : 'draft',
      feedback: undefined,
    })
    const sessionFor = (project: Project, hasErrors: boolean) =>
      provide(projectSession, {
        project: signal({
          projectIORefSignal: signal(project),
          executingEditor: signal({
            ...props.editor,
            hasErrors: () => hasErrors,
          }),
        } as unknown as ZDSProject),
      } as ProjectSessionService)

    await registry.configure([
      publish,
      sessions,
      provide(cloudStorageService, props.cloudStorage as CloudStorageService),
      provide(fileOperationsService, props.fileOperations),
      provide(authService, {
        token: signal(props.token),
        user: signal({ username: props.username }),
        state: signal({ matches: () => false }),
      } as unknown as AuthRegistryService),
    ])

    const [{ Component }] = registry.get(appHeaderEndItemsFacet)
    const view = render(
      <MemoryRouter>
        <Component className="" />
      </MemoryRouter>
    )
    try {
      expect(
        screen.queryByRole('button', { name: 'Publish' })
      ).not.toBeInTheDocument()
      await act(async () => {
        await registry.replace(sessions, [sessionFor(defaultProject, false)])
      })
      expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled()

      await act(async () => {
        await registry.replace(sessions, [
          sessionFor(
            {
              path: '/__zoo_cloud__/next-project',
              cloudProjectId: 'next-project',
            } as Project,
            true
          ),
        ])
      })
      expect(
        await screen.findByRole('button', { name: 'Pending Review' })
      ).toBeDisabled()

      await act(async () => {
        await registry.replace(sessions, [])
      })
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    } finally {
      view.unmount()
      await registry.dispose()
    }
  })
  test('highlights changes requested without putting feedback in the button', () => {
    mockState.useProjectStatus.mockReturnValue({
      publicationStatus: 'changes_requested',
      feedback: 'Add another view.',
    })
    renderPublishButton()
    const publishButton = screen.getByTestId('publish-button')
    expect(publishButton).toHaveAccessibleName('Changes requested')
    expect(publishButton).toHaveClass(getProjectHeaderButtonClasses(true))
    expect(screen.getByTestId('publish-button-icon')).toHaveAttribute(
      'data-icon',
      'triangleExclamation'
    )
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
  test('uses the default Publish action for non-publication statuses', () => {
    mockState.useProjectStatus.mockReturnValue({
      publicationStatus: 'draft',
    })
    renderPublishButton()
    const publishButton = screen.getByTestId('publish-button')
    expect(publishButton).toHaveAccessibleName('Publish')
    expect(screen.getByTestId('publish-button-icon')).toHaveAttribute(
      'data-icon',
      'share'
    )
  })
  test('uses the mounted cloud project even without a configured library', async () => {
    const dialog = await openPublishDialog(publishProps())
    expect(dialog.willCloneProjectToCloud).toBe(false)
    expect(mockState.getCurrentProjectPublicationDetails).toHaveBeenCalledWith(
      expect.objectContaining({ remoteProjectId: 'remote-123' })
    )
  })
  test('publishes the cloud clone contents while preserving later source edits', async () => {
    const duplicateToLibrary =
      vi.fn<HomeProjectActionsService['duplicateToLibrary']>()
    const writeToFile = vi
      .fn<PublishButtonProps['editor']['writeToFile']>()
      .mockResolvedValue(undefined)
    const homeActions = {
      canRename: vi.fn().mockReturnValue(true),
      rename: vi.fn(),
      getDuplicateToLibraryTargets: vi
        .fn()
        .mockReturnValue([cloudLibraryTarget]),
      duplicateToLibrary,
    }
    const codeState = {
      value: '',
    }
    const props = publishProps({
      codeState,
      project: localProject,
      homeActions,
      writeToFile,
    })
    duplicateToLibrary.mockImplementation(async () => {
      codeState.value = 'later source edit'
      return {
        address: { type: 'cloud', projectId: 'remote-123' },
        defaultFile: '/cloud/example/main.kcl',
        localProjectPath: '/cloud/example',
      }
    })
    const dialogProps = await openPublishDialog(props)
    expect(dialogProps.willCloneProjectToCloud).toBe(true)
    await act(async () => {
      await dialogProps.onSubmit(publishSubmission)
    })
    expect(writeToFile).toHaveBeenCalledWith('')
    expect(mockState.writeProjectTitleToProjectToml).not.toHaveBeenCalled()
    expect(duplicateToLibrary).toHaveBeenCalledWith(
      homeProject,
      'personal-cloud',
      {
        title: 'Example',
      }
    )
    expect(duplicateToLibrary).toHaveBeenCalledBefore(
      mockState.publishCurrentProject
    )
    expect(mockState.publishCurrentProject).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteProjectId: 'remote-123',
        currentFileContents: 'cloned snapshot',
      })
    )
  })
  test('does not publish when the cloud transfer fails', async () => {
    const duplicateToLibrary = vi
      .fn()
      .mockRejectedValue(new Error('Upload failed'))
    const homeActions = {
      canRename: vi.fn(),
      rename: vi.fn(),
      getDuplicateToLibraryTargets: vi
        .fn()
        .mockReturnValue([cloudLibraryTarget]),
      duplicateToLibrary,
    }
    const dialogProps = await openPublishDialog(
      publishProps({
        project: localProject,
        homeActions,
      })
    )
    await act(async () => {
      await expect(dialogProps.onSubmit(publishSubmission)).resolves.toBe(false)
    })
    expect(duplicateToLibrary).toHaveBeenCalledWith(
      homeProject,
      'personal-cloud',
      {
        title: 'Example',
      }
    )
    expect(mockState.publishCurrentProject).not.toHaveBeenCalled()
  })
})
