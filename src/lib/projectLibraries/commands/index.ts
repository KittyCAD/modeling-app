import { CommandBarOverwriteWarning } from '@src/components/CommandBarOverwriteWarning'
import { deferOperation } from '@src/lib/commands/operation'
import type { Command, CommandArgumentOption } from '@src/lib/commandTypes'
import { isDesktop } from '@src/lib/isDesktop'
import { projectRoute } from '@src/lib/navigation/paths'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import {
  catalogProjectDisplayNameExists,
  findCatalogProjectByPath,
  getCatalogProjectDisplayName,
} from '@src/lib/projectLibraries/catalog'
import {
  type CreateProjectLibraryTarget,
  createProjectForm,
  createProjectInLibrary,
  createProjectLibraryArgument,
  createTarget,
  getLibraryDestinationLabel,
  type ProjectDetails,
} from '@src/lib/projectLibraries/commands/createProject'
import { getProjectDeleteWarningMessage } from '@src/lib/projectLibraries/commands/deletion'
import {
  fileDestinationOptions,
  fileDestinations,
} from '@src/lib/projectLibraries/commands/fileDestinations'
import { projectOpenTarget } from '@src/lib/projectLibraries/commands/openTarget'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import type { ProjectLibrariesService } from '@src/lib/projectLibraries/registry/contract'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import toast from 'react-hot-toast'

export type ProjectsCommandSchema = {
  'Create project': ProjectDetails
  'Duplicate project': {
    project: string
    library: string
  }
  'Import file from URL': {
    name: string
    code?: string
    method: 'newProject' | 'existingProject'
    projectName?: string
    libraryId?: string
  }
}

type ProjectCommandAction = 'open' | 'rename' | 'delete' | 'duplicateToLibrary'

export function createProjectCommands({
  projectOperations,
  projectSession,
  projectLibraries,
  getCurrentProjectPath,
  getCurrentProjectLibraryId,
  getDefaultProjectUnits,
  getProjectLibraries,
  getCreateProjectLibraryTargets,
  navigateToProject,
  workspaceNavigation,
  getProjectCatalogEntries,
}: {
  projectOperations: Pick<ProjectOperationsService, 'writeFiles'>
  projectSession: Pick<ProjectSessionService, 'openFile'>
  projectLibraries: ProjectLibrariesService
  getCurrentProjectPath?: () => string | undefined
  getCurrentProjectLibraryId?: () => string | undefined
  getDefaultProjectUnits: () => BaseUnit
  getProjectLibraries?: () => readonly ProjectLibrary[]
  getCreateProjectLibraryTargets: () => readonly CreateProjectLibraryTarget[]
  navigateToProject: (address: ProjectAddress) => void | Promise<void>
  workspaceNavigation?: () =>
    | ((href: string) => void | Promise<void>)
    | undefined
  getProjectCatalogEntries: () => readonly ProjectCatalogEntry[]
}) {
  const defaultProjectFolderNameSnapshot = () =>
    projectLibraries.defaultProjectName

  const isCurrentProject = (project: ProjectCatalogEntry) => {
    const path = getCurrentProjectPath?.()
    return !!path && !!findCatalogProjectByPath([project], path)
  }
  const destinations = () =>
    fileDestinations(
      projectLibraries.projectDirectoryPath,
      getProjectCatalogEntries(),
      getCurrentProjectPath?.()
    )
  const openCreatedProject = (address: ProjectAddress) => {
    const navigate = workspaceNavigation?.()
    return navigate
      ? navigate(projectRoute(address))
      : navigateToProject(address)
  }

  const canUseProject = (
    action: ProjectCommandAction,
    project: ProjectCatalogEntry
  ) => {
    switch (action) {
      case 'open':
        return !!projectOpenTarget(
          project,
          projectLibraries,
          workspaceNavigation?.()
        )
      case 'rename':
        return projectLibraries.canRename(project)
      case 'delete':
        return projectLibraries.canDelete(project)
      case 'duplicateToLibrary':
        return projectLibraries.canDuplicateToLibrary(project)
    }
  }

  const selectedProject = (value: unknown, action: ProjectCommandAction) => {
    const project = getProjectCatalogEntries().find(
      (entry) => entry.id === value
    )
    return project && canUseProject(action, project) ? project : undefined
  }

  const projectOptions = (
    action: ProjectCommandAction
  ): CommandArgumentOption<string>[] => {
    const libraries = getProjectLibraries?.() ?? []
    return getProjectCatalogEntries()
      .filter((project) => canUseProject(action, project))
      .map((project) => ({
        name: getCatalogProjectDisplayName(project),
        description:
          libraries
            .filter((library) => project.libraryIds?.includes(library.id))
            .map((library) => library.title)
            .join(', ') || undefined,
        value: project.id,
        isCurrent: isCurrentProject(project),
      }))
  }

  const projectDisplayNameFromCommandValue = (
    value: unknown,
    action: ProjectCommandAction
  ) => {
    const target = selectedProject(value, action)
    if (target) {
      return getCatalogProjectDisplayName(target)
    }

    return 'Unavailable project'
  }

  const duplicateToLibraryTargets = (projectId: unknown) => {
    const target = selectedProject(projectId, 'duplicateToLibrary')
    if (!target) {
      return []
    }

    return projectLibraries
      .getDuplicateToLibraryTargets(target)
      .map((duplicateTarget) => ({
        project: target,
        duplicateTarget,
      }))
  }

  const selectedDuplicateToLibraryTarget = ({
    projectId,
    libraryId,
  }: {
    projectId: unknown
    libraryId: unknown
  }) => {
    if (typeof libraryId !== 'string') {
      return undefined
    }

    return duplicateToLibraryTargets(projectId).find(
      ({ duplicateTarget }) => duplicateTarget.library.id === libraryId
    )
  }

  type DuplicateInput = { argumentsToSubmit: { project?: unknown } }
  const duplicateToLibraryOptions = ({ argumentsToSubmit }: DuplicateInput) =>
    duplicateToLibraryTargets(argumentsToSubmit.project).map(
      ({ duplicateTarget }) => ({
        name: getLibraryDestinationLabel(duplicateTarget.library),
        value: duplicateTarget.library.id,
        isCurrent: false,
      })
    )

  const defaultDuplicateToLibraryId = (context: DuplicateInput) => {
    const targets = duplicateToLibraryTargets(context.argumentsToSubmit.project)
    const sourceTarget = targets.find(
      ({ duplicateTarget }) =>
        duplicateTarget.library.id === duplicateTarget.sourceLibrary.id
    )
    return (sourceTarget ?? targets[0])?.duplicateTarget.library.id ?? ''
  }

  const openFolderCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Open folder',
    displayName: 'Open Folder',
    description: 'Open a local folder as a project',
    groupId: 'projects',
    needsReview: false,
    operation: deferOperation(async () => {
      const result = await window.electron?.open({
        title: 'Open Folder',
        properties: ['openDirectory'],
      })
      const path = result?.filePaths[0]
      if (!path || result.canceled) return
      const address = { type: 'local', path } as const
      const navigate = workspaceNavigation?.()
      return navigate
        ? navigate(projectRoute(address))
        : navigateToProject(address)
    }),
  }

  const openProjectCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Open project',
    displayName: `Open project`,
    description: 'Open a project',
    groupId: 'projects',
    needsReview: false,
    operation: deferOperation((record) => {
      if (record) {
        const target = selectedProject(record.name, 'open')
        if (!target)
          return new Error('This project is no longer available to open.')
        const destination = projectOpenTarget(
          target,
          projectLibraries,
          workspaceNavigation?.()
        )
        if (destination?.kind === 'workspace') return destination.open()
        return projectLibraries.open(target).then((result) => {
          if (result?.defaultFile) return navigateToProject(result.address)
        })
      }
    }),
    args: {
      name: {
        required: true,
        inputType: 'options',
        options: () => projectOptions('open'),
      },
    },
  }

  const createProjectCommand = createProjectForm({
    getTargets: getCreateProjectLibraryTargets,
    getCurrentLibraryId: getCurrentProjectLibraryId,
    getDefaultUnits: getDefaultProjectUnits,
    defaultTitle: defaultProjectFolderNameSnapshot,
    async onSubmit(details) {
      const project = await createProjectInLibrary(
        details,
        getCreateProjectLibraryTargets(),
        defaultProjectFolderNameSnapshot(),
        getDefaultProjectUnits()
      )
      if (project instanceof Error) {
        toast.error(project.message)
        return
      }
      if (project) return openCreatedProject(project.address)
    },
  })

  const duplicateToLibraryCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Duplicate project',
    displayName: 'Duplicate project',
    description: 'Create an independent project in a selected library',
    groupId: 'projects',
    needsReview: true,
    operation: deferOperation((record) => {
      if (!record) {
        return
      }

      const target = selectedDuplicateToLibraryTarget({
        projectId: record.project,
        libraryId: record.library,
      })
      if (!target) {
        toast.error('Select a library that can receive this project.')
        return
      }

      return projectLibraries
        .duplicateToLibrary(target.project, target.duplicateTarget.library.id)
        .then((result) => {
          if (isCurrentProject(target.project) && result?.defaultFile) {
            return navigateToProject(result.address)
          }
        })
    }),
    reviewMessage: ({ argumentsToSubmit }) => {
      const target = selectedDuplicateToLibraryTarget({
        projectId: argumentsToSubmit.project,
        libraryId: argumentsToSubmit.library,
      })
      const projectName = projectDisplayNameFromCommandValue(
        argumentsToSubmit.project,
        'duplicateToLibrary'
      )
      const sourceLibrary = target?.duplicateTarget.sourceLibrary
      const targetLibrary = target?.duplicateTarget.library
      const differentType =
        sourceLibrary &&
        targetLibrary &&
        sourceLibrary.type !== targetLibrary.type

      return CommandBarOverwriteWarning({
        heading: differentType
          ? 'Duplicate project into a different library type?'
          : 'Duplicate project?',
        message:
          sourceLibrary && targetLibrary
            ? `Create a new project in "${getLibraryDestinationLabel(targetLibrary)}" from "${projectName}". The original project in "${getLibraryDestinationLabel(sourceLibrary)}" will be kept.`
            : `Create a new project from "${projectName}" in the selected library. The original will be kept.`,
      })
    },
    args: {
      project: {
        inputType: 'options',
        required: true,
        valueSummary: (value) =>
          projectDisplayNameFromCommandValue(value, 'duplicateToLibrary'),
        options: () => projectOptions('duplicateToLibrary'),
      },
      library: {
        inputType: 'options',
        required: true,
        valueSummary: (value) => {
          const library = getProjectLibraries?.().find(
            (library) => library.id === value
          )
          return library ? getLibraryDestinationLabel(library) : 'Library'
        },
        options: duplicateToLibraryOptions,
        defaultValue: defaultDuplicateToLibraryId,
      },
    },
  }

  const deleteProjectCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Delete project',
    displayName: `Delete project`,
    description: 'Delete a project',
    groupId: 'projects',
    needsReview: true,
    operation: deferOperation((record) => {
      if (record) {
        const target = selectedProject(record.name, 'delete')
        if (target) {
          return projectLibraries.delete(target)
        }

        return new Error('This project is no longer available to delete.')
      }
    }),
    reviewMessage: ({ argumentsToSubmit }) => {
      const target = selectedProject(argumentsToSubmit.name, 'delete')
      const projectDisplayName = projectDisplayNameFromCommandValue(
        argumentsToSubmit.name,
        'delete'
      )

      return CommandBarOverwriteWarning({
        heading: 'Are you sure you want to delete?',
        message: target
          ? getProjectDeleteWarningMessage(target, projectDisplayName)
          : `This will permanently delete the project "${projectDisplayName}" and all its contents.`,
      })
    },
    args: {
      name: {
        inputType: 'options',
        required: true,
        options: () => projectOptions('delete'),
      },
    },
  }

  const renameProjectCommand: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    icon: 'folder',
    name: 'Rename project',
    displayName: `Rename project`,
    description: 'Rename a project',
    groupId: 'projects',
    needsReview: true,
    operation: deferOperation((record) => {
      if (record) {
        const target = selectedProject(record.oldName, 'rename')
        if (target) {
          return projectLibraries.rename(target, record.newName)
        }
        return new Error('This project is no longer available to rename.')
      }
    }),
    args: {
      oldName: {
        displayName: 'Project',
        description: 'Project to retitle.',
        inputType: 'options',
        required: true,
        options: () => projectOptions('rename'),
        valueSummary: (value) =>
          projectDisplayNameFromCommandValue(value, 'rename'),
      },
      newName: {
        displayName: 'New title',
        inputType: 'string',
        required: true,
        validation: async ({ context, data }) => {
          const projectName = context.argumentsToSubmit.oldName
          const requestedName = data.newName
          if (!requestedName?.trim()) {
            return 'Enter a project name.'
          }
          const target = selectedProject(projectName, 'rename')
          if (!target) return 'This project is no longer available to rename.'
          const titleExists = catalogProjectDisplayNameExists({
            entries: getProjectCatalogEntries(),
            requestedName,
            projectId: target.id,
          })

          return titleExists
            ? `Project with title "${requestedName}" already exists`
            : true
        },
        defaultValue: (context: {
          argumentsToSubmit: { oldName?: unknown }
        }) => {
          const target = selectedProject(
            context.argumentsToSubmit.oldName,
            'rename'
          )
          return target ? getCatalogProjectDisplayName(target) : ''
        },
      },
    },
  }

  const importFileFromURL: Command = {
    scopes: GLOBAL_COMMAND_SCOPES,
    name: 'Import file from URL',
    hideFromSearch: true,
    groupId: 'projects',
    icon: 'file',
    description: 'Create a file',
    needsReview: true,
    operation: deferOperation(async (record) => {
      if (!record) return
      if (record.method === 'newProject') {
        const target = createTarget(
          getCreateProjectLibraryTargets(),
          record.libraryId
        )
        if (!target) return new Error('Choose an available project library.')
        const name = projectLibraries.defaultProjectName
        const project = await target.createProject.run({
          library: target.library,
          requestedProjectName: name,
          requestedProjectTitle: name,
          initialKclFile: { fileName: record.name, code: record.code ?? '' },
        })
        if (project) return openCreatedProject(project.address)
        return
      }
      const destination = destinations().find(
        (entry) => entry.id === record.projectName
      )
      if (record.method !== 'existingProject' || !destination)
        return new Error('This project is no longer available for import.')
      const [path] = await projectOperations.writeFiles(destination.path, [
        { path: record.name, contents: record.code ?? '' },
      ])
      await projectLibraries.refreshProjects()
      await projectSession.openFile(path, { projectPath: destination.path })
    }),
    args: {
      method: {
        inputType: 'options',
        required: true,
        skip: true,
        options: [
          { name: 'New project', value: 'newProject' },
          { name: 'Existing project', value: 'existingProject' },
        ],
        valueSummary: (value) =>
          value === 'newProject' ? 'New project' : 'Existing project',
      },
      libraryId: {
        ...createProjectLibraryArgument(
          () =>
            getCreateProjectLibraryTargets().map(({ library }) => ({
              name: getLibraryDestinationLabel(library),
              value: library.id,
            })),
          () =>
            createTarget(
              getCreateProjectLibraryTargets(),
              getCurrentProjectLibraryId?.()
            )?.library.id ??
            getCreateProjectLibraryTargets()[0]?.library.id ??
            ''
        ),
        hidden: (context) =>
          context.argumentsToSubmit.method !== 'newProject' ||
          getCreateProjectLibraryTargets().length <= 1,
        required: (context) =>
          context.argumentsToSubmit.method === 'newProject' &&
          getCreateProjectLibraryTargets().length > 1,
      },
      projectName: {
        inputType: 'options',
        required: (context) =>
          context.argumentsToSubmit.method === 'existingProject',
        skip: true,
        options: () =>
          fileDestinationOptions(destinations(), getCurrentProjectPath?.()),
        valueSummary: (value) =>
          destinations().find((entry) => entry.id === value)?.title ??
          'Unavailable project',
      },
      name: {
        inputType: 'string',
        required: isDesktop(),
        skip: true,
      },
      code: {
        inputType: 'text',
        required: true,
        skip: true,
        valueSummary(value) {
          const lineCount = value?.trim().split('\n').length
          return `${lineCount} line${lineCount === 1 ? '' : 's'}`
        },
      },
    },
    reviewMessage(commandBarContext) {
      const { method, projectName, name, libraryId } =
        commandBarContext.argumentsToSubmit
      if (method === 'newProject') {
        const target = createTarget(getCreateProjectLibraryTargets(), libraryId)
        return target
          ? `Create a new project in "${getLibraryDestinationLabel(target.library)}" with "${name}" from the URL?`
          : 'Choose an available project library.'
      }
      const project = destinations().find((entry) => entry.id === projectName)
      return project
        ? `Add "${name}" from the URL to "${project.title}"?`
        : 'Choose an available project.'
    },
  }

  return [
    openProjectCommand,
    ...(isDesktop() ? [openFolderCommand] : []),
    createProjectCommand,
    duplicateToLibraryCommand,
    deleteProjectCommand,
    renameProjectCommand,
    importFileFromURL,
  ]
}
