import type { Project as SessionProject } from '@src/lib/projectSession/next/types'
import type { Project } from '@src/lib/project'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { FILE_EXT, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'

export function projectPaneData(
  { contents, metadata, storage }: SessionProject,
  entries: ReturnType<ProjectSessionService['listFiles']>
): Project {
  return {
    ...contents,
    ...metadata.library,
    metadata: contents.metadata ?? null,
    title: metadata.title,
    readWriteAccess: metadata.readWriteAccess,
    cloudProjectId: storage?.projectId,
    default_file: fsZds.join(
      contents.path,
      metadata.defaultFile ?? PROJECT_ENTRYPOINT
    ),
    kcl_file_count: entries.filter(
      ({ children, name }) =>
        children === null && name.toLowerCase().endsWith(FILE_EXT)
    ).length,
    directory_count: entries.filter(({ children }) => children !== null).length,
  }
}
