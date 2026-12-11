import { matcherFacet } from '../core/matching.ts'
import { service } from '../core/architecture.ts'
import type { Entry, RelativePath, Resource } from '../file-system/contract.ts'
import type { LayoutNode } from '../layout/model.ts'

export interface FolderMatchContext {
  readonly title: string
  readonly signal: AbortSignal
  readonly origin?: Resource['origin']
  list(path?: RelativePath): Promise<readonly Entry[]>
  readText(path: RelativePath): Promise<string>
}

export interface FileMatchContext {
  readonly src: string
  readonly contents: string
  readonly languageId?: string
  readonly mediaType?: string
}

interface WorkspaceType<Rule> {
  readonly id: string
  readonly label: string
  readonly priority?: number
  readonly matches: Rule
  readonly layout: LayoutNode
}

export type FolderWorkspaceType = WorkspaceType<'*' | ((source: FolderMatchContext) => boolean | Promise<boolean>)> & {
  readonly entrypoint?: (source: FolderMatchContext) => Promise<RelativePath | undefined>
}
export type FileWorkspaceType = WorkspaceType<'*' | `.${string}` | ((source: FileMatchContext) => boolean)>

export const folderWorkspaces = matcherFacet<FolderWorkspaceType>()
export const fileWorkspaces = matcherFacet<FileWorkspaceType>()

export interface ResourceWorkspaceService {
  open(resource: Resource): Promise<void>
  ascribe(id: string): Promise<void>
  openFrom(load: (signal: AbortSignal) => Promise<Resource>): Promise<void>
  folderTypes(): readonly FolderWorkspaceType[]
}

export const resourceWorkspaces = service<ResourceWorkspaceService>('Resource workspaces')
