import { deferOperation } from '@src/lib/commands/operation'
import type { Command } from '@src/lib/commandTypes'
import { PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import {
  downloadKclSample,
  everyKclSample,
  findKclSample,
} from '@src/lib/kclSamples'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import type { ProjectOperationsService } from '@src/lib/projectSession/projectOperations'
import type { ProjectLibrariesService } from '@src/lib/projectLibraries/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'
import { getStringAfterLastSeparator } from '@src/lib/paths'
import type { ProjectLibraryInitialProject } from '@src/lib/projectLibraries'
import {
  type CreateProjectLibraryTarget,
  createProjectLibraryArgument,
  createTarget,
  resolveImportTarget,
} from '@src/lib/projectLibraries/commands/createProject'
import {
  fileDestinationOptions,
  fileDestinations,
} from '@src/lib/projectLibraries/commands/fileDestinations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { createAddFileToProjectCommand } from '@src/lib/projectSession/addFileToProject'
import { trap } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import toast from 'react-hot-toast'

/** The legacy shell can import into another project. The session shell
 * contributes its own Add File command bound to the open document. */
interface FileCommandDependencies {
  usesProjectSession: () => boolean
  getProjectCatalogEntries: () => readonly ProjectCatalogEntry[]
  getCreateProjectLibraryTargets: () => readonly CreateProjectLibraryTarget[]
  getCurrentProjectLibraryId: () => string | undefined
  getProject: () => { path: string } | undefined
  navigateToProject: (address: ProjectAddress) => void | Promise<void>
  fileOperations: Pick<
    FileOperationsRegistryService,
    'readFile' | 'createUniqueDirectory'
  >
  projectLibraries: Pick<
    ProjectLibrariesService,
    'projectDirectoryPath' | 'defaultProjectName' | 'refreshProjects'
  >
  projectOperations: Pick<ProjectOperationsService, 'writeFiles'>
  projectSession: Pick<ProjectSessionService, 'openFile'>
}

async function readFiles(
  data: Record<string, unknown>,
  files: FileCommandDependencies['fileOperations']
): Promise<
  { initialProject: ProjectLibraryInitialProject; sampleName?: string } | Error
> {
  if (data.source === 'kcl-samples' && typeof data.sample === 'string') {
    if (!findKclSample(data.sample)?.files.length)
      return new Error("Couldn't find KCL sample.")
    const { requestedProjectName, initialProject } = await downloadKclSample(
      data.sample,
      { assetUrlPrefix: isDesktop() ? '.' : '' }
    )
    return { sampleName: requestedProjectName, initialProject }
  }
  const file = isArray(data.files) ? data.files[0] : data.files
  if (
    data.source !== 'local' ||
    !(typeof file === 'string' || file instanceof File)
  )
    return new Error('Choose a file to import.')
  const name =
    typeof file === 'string' ? getStringAfterLastSeparator(file) : file.name
  const bytes =
    typeof file === 'string'
      ? new Uint8Array(await files.readFile(file))
      : new Uint8Array(await file.arrayBuffer())
  return {
    initialProject: {
      entrypointFilePath: name,
      files: [{ requestedFileName: name, requestedData: bytes }],
    },
  }
}

export function createFileCommands(deps: FileCommandDependencies) {
  const {
    getCreateProjectLibraryTargets: createProjectLibraryTargets,
    getProject,
  } = deps
  const createProjectLibraryOptions = () =>
    createProjectLibraryTargets().map((target) => ({
      name: target.library.title,
      value: target.library.id,
      isCurrent: false,
    }))
  const defaultCreateProjectLibraryId = () =>
    createProjectLibraryOptions()[0]?.value ?? ''

  const destinations = () =>
    fileDestinations(
      deps.projectLibraries.projectDirectoryPath,
      deps.getProjectCatalogEntries(),
      getProject()?.path
    )
  const currentDestination = () =>
    destinations().find((entry) => entry.path === getProject()?.path)
  const selectedLibrary = () =>
    createTarget(
      createProjectLibraryTargets(),
      deps.getCurrentProjectLibraryId()
    )
  const addKCLFileToProject = createAddFileToProjectCommand({
    isAvailable: () => !deps.usesProjectSession(),
    operation: deferOperation(async (data) => {
      if (!data) return
      const opened = getProject()
      const isNew = data.method === 'newProject'
      const library = isNew ? selectedLibrary() : undefined
      if (isNew && (!library || !data.newProjectName))
        return new Error('Choose an available project library and title.')
      const destination = () =>
        destinations().find((entry) => entry.id === data.projectName)
      const existing = isNew ? undefined : destination()
      if (!isNew && (!existing || data.method !== 'existingProject'))
        return new Error('Choose an available project.')

      const imported = await readFiles(data, deps.fileOperations)
      if (imported instanceof Error) return imported
      const { initialProject, sampleName } = imported
      if (library) {
        const target = resolveImportTarget(
          createProjectLibraryTargets(),
          library
        )
        if (!target)
          return new Error(
            'The selected project library is no longer available.'
          )
        const title = data.newProjectName
        const project = await target.createProject.run({
          library: target.library,
          requestedProjectTitle: title,
          requestedProjectName: getProjectDirectoryNameFromTitle(
            title,
            deps.projectLibraries.defaultProjectName
          ),
          // An imported model cannot be the project's KCL entrypoint.
          initialProject: initialProject.entrypointFilePath.endsWith('.kcl')
            ? initialProject
            : {
                entrypointFilePath: PROJECT_ENTRYPOINT,
                files: [
                  {
                    requestedFileName: PROJECT_ENTRYPOINT,
                    requestedData: new Uint8Array(),
                  },
                  ...initialProject.files,
                ],
              },
        })
        if (
          project &&
          getProject() === opened &&
          initialProject.entrypointFilePath.endsWith('.kcl')
        ) {
          await deps.navigateToProject(project.address)
        }
        return
      }

      // Downloading a sample or reading a file can outlive the destination.
      if (!existing || destination()?.path !== existing.path)
        return new Error('This project is no longer available for import.')
      const root = existing.path
      const folder = sampleName
        ? await deps.fileOperations.createUniqueDirectory(root, sampleName)
        : root
      const paths = await deps.projectOperations.writeFiles(
        root,
        initialProject.files.map((file) => ({
          path: fsZds.relative(
            root,
            fsZds.join(folder, file.requestedFileName)
          ),
          contents: file.requestedData,
        }))
      )
      await deps.projectLibraries.refreshProjects()
      if (getProject() !== opened) return
      const index = initialProject.files.findIndex(
        (file) => file.requestedFileName === initialProject.entrypointFilePath
      )
      if (index >= 0 && initialProject.entrypointFilePath.endsWith('.kcl'))
        await deps.projectSession.openFile(paths[index], { projectPath: root })
    }),
    description:
      'Add KCL file, Zoo sample, or 3D model to new or existing project.',
    destinationArgs: {
      method: {
        inputType: 'options',
        required: true,
        skip: true,
        defaultValue: 'existingProject',
        options: window.electron
          ? [
              { name: 'New project', value: 'newProject', isCurrent: true },
              { name: 'Existing project', value: 'existingProject' },
            ]
          : [{ name: 'Existing project', value: 'existingProject' }],
        valueSummary(value) {
          return value === 'newProject' ? 'New project' : 'Existing project'
        },
      },
      projectName: {
        inputType: 'options',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'existingProject',
        skip: true,
        defaultValue: () => currentDestination()?.id,
        options: () =>
          fileDestinationOptions(destinations(), getProject()?.path),
        valueSummary: (value) =>
          destinations().find((entry) => entry.id === value)?.title ??
          'Unavailable project',
      },
      newProjectName: {
        inputType: 'string',
        required: (commandsContext) =>
          commandsContext.argumentsToSubmit.method === 'newProject',
        skip: true,
      },
    },
  })

  const createASample: Command = {
    scopes: [HOME_COMMAND_SCOPE],
    name: 'create-a-sample',
    displayName: 'Create a sample',
    description: 'Create a new project from a Zoo Sample',
    needsReview: false,
    icon: 'importFile',
    groupId: 'application',
    operation: deferOperation((data) => {
      if (data) {
        const kclSample = findKclSample(data.sample)
        if (!kclSample) {
          toast.error(
            'The command could not be submitted, unable to find Zoo sample.'
          )
          return
        }
        const target = createTarget(
          createProjectLibraryTargets(),
          data.libraryId
        )
        if (!target) {
          toast.error(
            'Add a writable project library before creating a sample.'
          )
          return
        }

        return downloadKclSample(data.sample, {
          assetUrlPrefix: isDesktop() ? '.' : '',
        })
          .then(async ({ requestedProjectName, sample, initialProject }) => {
            const current = resolveImportTarget(
              createProjectLibraryTargets(),
              target
            )
            if (!current)
              return Promise.reject(
                new Error(
                  'The selected project library is no longer available.'
                )
              )
            const project = await current.createProject.run({
              library: current.library,
              requestedProjectName,
              requestedProjectTitle: sample.title,
              initialProject,
            })
            if (!project?.default_file) {
              return Promise.reject(
                new Error('Unable to create the sample project.')
              )
            }

            await deps.navigateToProject(project.address)
          })
          .catch((error: unknown) => {
            trap(
              error instanceof Error
                ? error
                : new Error('Unable to create the sample project.')
            )
          })
      }
    }),
    args: {
      source: {
        inputType: 'string',
        required: true,
        skip: true,
        defaultValue: 'local',
        hidden: true,
      },
      sample: {
        inputType: 'options',
        required: true,
        valueSummary(value) {
          const MAX_LENGTH = 12
          if (typeof value === 'string') {
            return value.length > MAX_LENGTH
              ? `${value.substring(0, MAX_LENGTH)}...`
              : value
          }
          return value
        },
        options: everyKclSample.map((sample) => {
          return {
            value: sample.pathFromProjectDirectoryToFirstFile,
            name: sample.title,
          }
        }),
      },
      libraryId: createProjectLibraryArgument(
        createProjectLibraryOptions,
        defaultCreateProjectLibraryId
      ),
    },
  }

  return { addKCLFileToProject, createASample }
}
