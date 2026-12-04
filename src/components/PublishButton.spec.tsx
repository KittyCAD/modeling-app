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
vi.mock('@src/components/PublishDialog', () => ({
  PublishDialog: (props: PublishDialogTestProps) => {
    mockState.publishDialogProps = props
    return <div data-testid="publish-dialog" />
  },
}))

import {
  PublishButton,
  PublishProjectButton,
} from '@src/components/PublishButton'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { App } from '@src/lib/app'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Project } from '@src/lib/project'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
} from '@src/lib/projectLibraries'
import type {
  HomeProjectActionsService,
  HomeProjectDuplicateToLibraryTarget,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
import { MemoryRouter } from 'react-router-dom'

const defaultProject = {
  cloudProjectId: 'remote-123',
  path: '/projects/example',
  libraryType: CLOUD_PROJECT_LIBRARY_TYPE,
} as Project
const localProject = {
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
function createApp({
  project = defaultProject,
  homeProjectActions,
  writeToFile = vi.fn().mockResolvedValue(undefined),
  closeProject = vi.fn(),
  settingsSend = vi.fn(),
  codeState = {
    value: '',
  },
}: {
  project?: Project
  homeProjectActions?: HomeProjectActionsService
  writeToFile?: ReturnType<typeof vi.fn>
  closeProject?: ReturnType<typeof vi.fn>
  settingsSend?: ReturnType<typeof vi.fn>
  codeState?: {
    value: string
  }
} = {}) {
  return {
    fileOperations,
    projectSignal: {
      value: {
        projectIORefSignal: {
          value: project,
        },
      },
    },
    userFeatures: {
      useHas: () => false,
    },
    auth: {
      useAuthState: () => ({
        matches: () => false,
      }),
      useToken: () => 'token-123',
      useUser: () => ({
        username: 'zoonaut',
      }),
    },
    singletons: {
      kclManager: {
        astSignal: {
          value: {
            body: [],
          },
        },
        isAstBodyEmpty: () => false,
        hasErrors: () => false,
        wasmInstancePromise: Promise.resolve({}),
        path: '/projects/example/main.kcl',
        get code() {
          return codeState.value
        },
        writeToFile,
      },
    },
    closeProject,
    settings: {
      actor: {
        send: settingsSend,
      },
    },
    registry: {
      required: (service: unknown) => {
        if (service === homeProjectActionsService) {
          return homeProjectActions
        }
        if (service === cloudStorageService) {
          return {
            publishCurrentProject: mockState.publishCurrentProject,
            getCurrentProjectPublicationDetails:
              mockState.getCurrentProjectPublicationDetails,
            idFor: () => 'remote-123',
          }
        }
        return undefined
      },
      optional: (service: unknown) => {
        if (service === homeProjectActionsService) return homeProjectActions
        if (service === cloudStorageService)
          return {
            publishCurrentProject: mockState.publishCurrentProject,
            getCurrentProjectPublicationDetails:
              mockState.getCurrentProjectPublicationDetails,
            idFor: () => 'remote-123',
          }
        return undefined
      },
      get: (valueSpec: unknown) => {
        if (valueSpec === homeProjectEntriesFacet) return [homeProject]
        if (valueSpec === cloudStorageService)
          return {
            publishCurrentProject: mockState.publishCurrentProject,
            getCurrentProjectPublicationDetails:
              mockState.getCurrentProjectPublicationDetails,
            idFor: () => 'remote-123',
          }
        return []
      },
    },
  } as unknown as App
}
function renderPublishButton(app = createApp()) {
  return render(
    <MemoryRouter>
      <PublishButton app={app} />
    </MemoryRouter>
  )
}
async function openPublishDialog(app: App) {
  renderPublishButton(app)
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
      expect(publishButton).not.toHaveClass('bg-warn-10/60')
      expect(mockState.useProjectStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          publishCurrentProject: mockState.publishCurrentProject,
        }),
        'remote-123',
        'token-123'
      )
    }
  )
  test('highlights changes requested without putting feedback in the button', () => {
    mockState.useProjectStatus.mockReturnValue({
      publicationStatus: 'changes_requested',
      feedback: 'Add another view.',
    })
    renderPublishButton()
    const publishButton = screen.getByTestId('publish-button')
    expect(publishButton).toHaveAccessibleName('Changes requested')
    expect(publishButton).toHaveClass('bg-warn-10/60')
    expect(publishButton).toHaveClass('border-warn-80')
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
  test('publishes the cloud clone contents while preserving later source edits', async () => {
    const duplicateToLibrary = vi.fn().mockResolvedValue({
      defaultFile: '/cloud/example/main.kcl',
      localProjectPath: '/cloud/example',
    })
    const writeToFile = vi.fn().mockResolvedValue(undefined)
    const closeProject = vi.fn()
    const settingsSend = vi.fn()
    const homeProjectActions = {
      canRename: vi.fn().mockReturnValue(true),
      rename: vi.fn(),
      getDuplicateToLibraryTargets: vi
        .fn()
        .mockReturnValue([cloudLibraryTarget]),
      duplicateToLibrary,
    } as unknown as HomeProjectActionsService
    const codeState = {
      value: '',
    }
    const app = createApp({
      codeState,
      project: localProject,
      homeProjectActions,
      writeToFile,
      closeProject,
      settingsSend,
    })
    duplicateToLibrary.mockImplementation(async () => {
      codeState.value = 'later source edit'
      return {
        defaultFile: '/cloud/example/main.kcl',
        localProjectPath: '/cloud/example',
      }
    })
    const dialogProps = await openPublishDialog(app)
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
    expect(closeProject).not.toHaveBeenCalled()
    expect(settingsSend).not.toHaveBeenCalled()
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
  test('stops publication if the project closes while its editor is saving', async () => {
    const project = new AbortController()
    const saved = Promise.withResolvers<{ path: string; contents: string }>()
    const save = vi.fn(() => saved.promise)
    const rename = vi.fn()
    const app = createApp({
      homeProjectActions: {
        canRename: () => true,
        rename,
      } as unknown as HomeProjectActionsService,
    })
    render(
      <MemoryRouter>
        <PublishProjectButton
          app={app}
          project={{
            path: localProject.path,
            name: 'example',
            title: 'Example',
          }}
          cloudId="remote-123"
          isCloud
          projectLifetime={project.signal}
          source={{
            ready: true,
            save,
            wasm: Promise.resolve({} as ModuleType),
          }}
        />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByTestId('publish-button'))
    const dialog = mockState.publishDialogProps
    if (!dialog) throw new Error('Publish dialog did not open')
    await act(async () => {
      const submitted = dialog.onSubmit(publishSubmission)
      await waitFor(() => expect(save).toHaveBeenCalledOnce())
      project.abort()
      saved.resolve({
        path: '/projects/example/part.kcl',
        contents: 'part = 42',
      })
      expect(await submitted).toBe(false)
    })
    expect(rename).not.toHaveBeenCalled()
    expect(mockState.publishCurrentProject).not.toHaveBeenCalled()
  })

  test('does not publish when the cloud transfer fails', async () => {
    const duplicateToLibrary = vi
      .fn()
      .mockRejectedValue(new Error('Upload failed'))
    const homeProjectActions = {
      getDuplicateToLibraryTargets: vi
        .fn()
        .mockReturnValue([cloudLibraryTarget]),
      duplicateToLibrary,
    } as unknown as HomeProjectActionsService
    const dialogProps = await openPublishDialog(
      createApp({
        project: localProject,
        homeProjectActions,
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
