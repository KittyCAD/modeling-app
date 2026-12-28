import type { DirectoryProjectSummary } from '@src/lib/projectLibraries/directoryScanner'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { inputs, observeService, observe } from '@src/registry/inputs'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import type { Project } from '@src/lib/project'
import type { DuplicateProjectResult } from '@src/lib/projectDuplication'
import type {
  ProjectLibrary,
  ProjectLibraryInitialProject,
  ProjectLibraryPresentation,
  ProjectLibrarySetting,
  ProjectLibraryType,
} from '@src/lib/projectLibraries'
import { mergeProjectLibrarySettings } from '@src/lib/projectLibraries'
import { isArray } from '@src/lib/utils'
import { contract, Facet, type Registry, service } from 'plankton'

type CloudProjectRelationship = {
  remoteProject?: RemoteProjectSummary
}

import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'
import type { HomeProjectOpenResult } from '@src/lib/homeProjects/registry/contract'
import type { ComponentType } from 'react'
export type ProjectLibrarySettingDefaultContribution =
  | ProjectLibrarySetting
  | readonly ProjectLibrarySetting[]
export interface ProjectLibrarySettingDefaultPolicyInput {
  initialDefaultDir: string
  legacyProjectDirectory?: string
  isDesktop: boolean
}
export interface ProjectLibrarySettingDefaultPolicy {
  id: string
  priority?: number
  getDefaultLibraries: (
    input: ProjectLibrarySettingDefaultPolicyInput
  ) => readonly ProjectLibrarySetting[] | undefined
}
export type ProjectLibrarySettingDefaultPolicyContribution =
  | ProjectLibrarySettingDefaultPolicy
  | readonly ProjectLibrarySettingDefaultPolicy[]
export type ProjectLibraryRealizationsInvalidationInput = {
  libraryId?: string
}
export interface ProjectLibraryRealizationsService {
  /**
   * Refreshes configured realization discovery. Prefer passing `libraryId`
   * whenever the caller knows which library changed.
   */
  invalidate: (input?: ProjectLibraryRealizationsInvalidationInput) => void
}
export interface ProjectLibraryOperation<
  Input extends {
    library: ProjectLibrary
  },
  Result = unknown,
> {
  isAvailable?: (input: { library: ProjectLibrary }) => boolean
  run: (input: Input) => Result | Promise<Result>
}
export interface ProjectLibraryCreateProjectInput {
  library: ProjectLibrary
  requestedProjectName: string
  requestedProjectTitle: string
  /** Optional KCL file to write before publishing the new project. */
  initialKclFile?: {
    fileName: string
    code: string
  }
  /** Optional complete project to write before publishing it. */
  initialProject?: ProjectLibraryInitialProject
}
export interface ProjectLibraryProjectInput {
  library: ProjectLibrary
  project: ProjectCatalogEntry
}
export type ProjectLibraryOpenProjectInput = ProjectLibraryProjectInput
export type ProjectLibraryDuplicateProjectInput = ProjectLibraryProjectInput
export interface ProjectLibraryRenameProjectInput
  extends ProjectLibraryProjectInput {
  requestedName: string
}
export type ProjectLibraryDeleteProjectInput = ProjectLibraryProjectInput
export interface ProjectLibraryCloneProjectFromInput
  extends ProjectLibraryProjectInput {
  targetLibrary: ProjectLibrary
}
export interface ProjectLibraryCloneProjectSource {
  localProjectPath: string
  localProjectName: string
  defaultFile?: string
  files?: readonly { relativePath: string; data: Uint8Array }[]
}
export interface ProjectLibraryCloneProjectToInput
  extends ProjectLibraryProjectInput {
  sourceLibrary: ProjectLibrary
  source: ProjectLibraryCloneProjectSource
  requestedProjectTitle?: string
}
export interface ProjectLibraryCloneProjectResult {
  address: ProjectAddress
  localProjectPath?: string
  defaultFile?: string
}
export interface ProjectLibraryCloneProjectFromOperation
  extends ProjectLibraryOperation<
    ProjectLibraryCloneProjectFromInput,
    ProjectLibraryCloneProjectSource | undefined
  > {
  canCloneProject?: (input: ProjectLibraryProjectInput) => boolean
}
export interface ProjectLibraryCloneProjectToOperation
  extends ProjectLibraryOperation<
    ProjectLibraryCloneProjectToInput,
    ProjectLibraryCloneProjectResult | undefined
  > {
  canReceiveProject?: (
    input: Omit<ProjectLibraryCloneProjectToInput, 'source'>
  ) => boolean
}
export interface ProjectLibraryTypeOperations {
  discover?: ProjectLibraryOperation<
    { library: ProjectLibrary; signal: AbortSignal },
    number
  >
  refresh?: ProjectLibraryOperation<
    {
      library: ProjectLibrary
    },
    Error | undefined
  >
  createProject?: ProjectLibraryOperation<
    ProjectLibraryCreateProjectInput,
    (Project & { address: ProjectAddress }) | undefined
  >
  openProject?: ProjectLibraryOperation<
    ProjectLibraryOpenProjectInput,
    HomeProjectOpenResult | undefined
  >
  duplicateProject?: ProjectLibraryOperation<
    ProjectLibraryDuplicateProjectInput,
    DuplicateProjectResult | undefined
  >
  renameProject?: ProjectLibraryOperation<ProjectLibraryRenameProjectInput>
  deleteProject?: ProjectLibraryOperation<ProjectLibraryDeleteProjectInput>
  cloneProjectFrom?: ProjectLibraryCloneProjectFromOperation
  cloneProjectTo?: ProjectLibraryCloneProjectToOperation
}
export interface ProjectLibraryHomeDetailProps {
  library: ProjectLibrary
  registry: Registry
}

export interface ProjectLibraryHomeMenuProps {
  library: ProjectLibrary
}

/**
 * Projects discovered through a relationship provider can be assigned to a
 * library by policy instead of by their local storage path. Keeping the policy
 * on the library definition lets different libraries project the same remote
 * index according to their own domain boundary.
 */
export interface ProjectLibraryRelationshipMembershipPolicy {
  libraryId: string
  includes: (input: { relationship: CloudProjectRelationship }) => boolean
}
export interface ProjectLibraryTypeContribution {
  type: ProjectLibraryType
  title: string
  /** Libraries discovered by this type in addition to configured settings. */
  libraries?: readonly ProjectLibrary[]
  icon?: string
  order?: number
  /** Supplies presentation for configured and discovered libraries on Home. */
  describeLibrary?: (library: ProjectLibrary) => ProjectLibraryPresentation
  /** Optional inline content for the library detail description on Home. */
  homeDetails?: ComponentType<ProjectLibraryHomeDetailProps>
  /** Group this library type on Home, after libraries without a section. */
  homeSection?: {
    title: string
    /** Keep the overview accessible when this action is available. */
    CreateButton?: ComponentType<{ registry: Registry }>
  }
  homeMenu?: ComponentType<ProjectLibraryHomeMenuProps>
  /** Policies assigning provider relationships to specific libraries. */
  relationshipMembershipPolicies?: readonly ProjectLibraryRelationshipMembershipPolicy[]
  operations?: ProjectLibraryTypeOperations
  /**
   * Discover local project folders for one configured library. Implementations
   * return observations only; identity resolution across cloud project IDs is not
   * part of the projectLibraries contract.
   */
  readRealizations?: (input: {
    library: ProjectLibrary
    signal: AbortSignal
    /** Publish the observations gathered so far during discovery. */
    onProgress?: (realizations: DirectoryProjectSummary[]) => void
  }) => Promise<DirectoryProjectSummary[]>
}
export function getHomeProjectEntriesForLibrary(
  projects: readonly ProjectCatalogEntry[],
  libraryId: string
) {
  return projects.filter((project) => project.libraryIds?.includes(libraryId))
}
export function combineProjectLibraryTypes(
  contributions: readonly ProjectLibraryTypeContribution[]
) {
  const typeById = new Map<ProjectLibraryType, ProjectLibraryTypeContribution>()
  for (const contribution of contributions) {
    const previousContribution = typeById.get(contribution.type)
    const operations = {
      ...previousContribution?.operations,
      ...contribution.operations,
    }
    const relationshipMembershipPolicies = [
      ...(previousContribution?.relationshipMembershipPolicies ?? []),
      ...(contribution.relationshipMembershipPolicies ?? []),
    ]
    const nextContribution: ProjectLibraryTypeContribution = {
      ...previousContribution,
      ...contribution,
    }
    const libraries = [
      ...(previousContribution?.libraries ?? []),
      ...(contribution.libraries ?? []),
    ]
    if (libraries.length)
      nextContribution.libraries = [
        ...new Map(libraries.map((library) => [library.id, library])).values(),
      ]
    if (Object.keys(operations).length > 0) {
      nextContribution.operations = operations
    }
    if (relationshipMembershipPolicies.length > 0) {
      nextContribution.relationshipMembershipPolicies =
        relationshipMembershipPolicies
    }
    typeById.set(contribution.type, nextContribution)
  }
  return typeById
}
export function getProjectLibraryOperation<
  OperationName extends keyof ProjectLibraryTypeOperations,
>(
  libraryType: ProjectLibraryTypeContribution | undefined,
  library: ProjectLibrary,
  operationName: OperationName
): ProjectLibraryTypeOperations[OperationName] | undefined {
  const operation = libraryType?.operations?.[operationName]
  if (!operation) {
    return undefined
  }
  if (
    operation.isAvailable &&
    !operation.isAvailable({
      library,
    })
  ) {
    return undefined
  }
  return operation
}
export function getProjectLibraryCreateProjectOperation(
  libraryType: ProjectLibraryTypeContribution | undefined,
  library: ProjectLibrary
) {
  return getProjectLibraryOperation(libraryType, library, 'createProject')
}
export function combineProjectLibrarySettingDefaults(
  contributions: readonly ProjectLibrarySettingDefaultContribution[]
) {
  return mergeProjectLibrarySettings(
    contributions.flatMap((contribution) =>
      isArray(contribution) ? contribution : [contribution]
    )
  )
}
export function combineProjectLibrarySettingDefaultPolicies(
  contributions: readonly ProjectLibrarySettingDefaultPolicyContribution[]
) {
  return contributions
    .flatMap((contribution) =>
      isArray(contribution) ? contribution : [contribution]
    )
    .toSorted((a, b) => {
      const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0)
      return priorityDiff === 0 ? a.id.localeCompare(b.id) : priorityDiff
    })
}
export function resolveProjectLibrarySettingDefaults(
  policies: readonly ProjectLibrarySettingDefaultPolicy[],
  input: ProjectLibrarySettingDefaultPolicyInput
) {
  for (const policy of policies) {
    const defaults = policy.getDefaultLibraries(input)
    if (defaults && defaults.length > 0) {
      return mergeProjectLibrarySettings(defaults)
    }
  }
  return []
}
/** Directory selection and refresh behavior shared by project-library consumers. */
export interface ProjectLibrariesService {
  readonly projectDirectoryPath: string
  /** Command destinations in the active directory, keyed by relative path. */
  readonly localProjects: readonly {
    name: string
    title?: string
    path: string
  }[]
  /** Wait for the current catalog read before a launch snapshots its options. */
  whenLocalProjectsReady: () => Promise<void>
  readonly defaultProjectName: string
  refreshProjects: () => Promise<void>
}
export const projectLibrariesContract = contract({
  projectLibrariesService:
    service<ProjectLibrariesService>('project-libraries'),
  projectLibraryRealizationsService: service<ProjectLibraryRealizationsService>(
    'project-library-realizations'
  ),
  projectLibraryTypesFacet: new Facet<
    ProjectLibraryTypeContribution,
    Map<ProjectLibraryType, ProjectLibraryTypeContribution>
  >('project-library-types', combineProjectLibraryTypes),
  projectLibrarySettingDefaultsFacet: new Facet<
    ProjectLibrarySettingDefaultContribution,
    ProjectLibrarySetting[]
  >('project-library-setting-defaults', combineProjectLibrarySettingDefaults),
  projectLibrarySettingDefaultPoliciesFacet: new Facet<
    ProjectLibrarySettingDefaultPolicyContribution,
    ProjectLibrarySettingDefaultPolicy[]
  >(
    'project-library-setting-default-policies',
    combineProjectLibrarySettingDefaultPolicies
  ),
})
export const {
  projectLibrariesService,
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
  projectLibrarySettingDefaultsFacet,
  projectLibrarySettingDefaultPoliciesFacet,
} = projectLibrariesContract

export const observations = inputs({
  projectLibraryTypesFacet: observe(projectLibraryTypesFacet),
  projectLibrariesService: observeService(projectLibrariesService),
  projectLibrarySettingDefaultsFacet: observe(
    projectLibrarySettingDefaultsFacet
  ),
  projectLibrarySettingDefaultPoliciesFacet: observe(
    projectLibrarySettingDefaultPoliciesFacet
  ),
})
