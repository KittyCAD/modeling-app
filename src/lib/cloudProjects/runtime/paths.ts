import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { webSafePathSplit } from '@src/lib/pathUtils'
const EXCLUDED_PROJECT_PATH_PARTS = new Set([
  '._meta',
  '.git',
  '.hg',
  '.svn',
  '.jj',
])
export function normalizeProjectPath(targetPath: string) {
  const normalized = targetPath.replaceAll('\\', '/')
  if (normalized === '/') {
    return normalized
  }
  return normalized.replace(/\/+$/g, '')
}

export function normalizeRelativePath(relativePath: string) {
  return relativePath
    .replaceAll('\\', '/')
    .replace(/^\/+/g, '')
    .replace(/^(?:\.\/)+/g, '')
}

export function isExcludedProjectPath(targetPath: string) {
  return webSafePathSplit(normalizeProjectPath(targetPath)).some((part) =>
    EXCLUDED_PROJECT_PATH_PARTS.has(part)
  )
}

export function cloudMountRoot(paths: Pick<IZooDesignStudioFS, 'resolve'>) {
  return paths.resolve('/__zoo_cloud__')
}

/** File-only operations and old bookmarks can refer to a mounted project or one of its files. */
export function mountedCloudPath(
  paths: Pick<IZooDesignStudioFS, 'resolve' | 'relative' | 'sep'>,
  path: string
) {
  const relative = getContainedRelativePath(paths, cloudMountRoot(paths), path)
  if (relative === undefined) return undefined
  const [projectId, ...file] = relative.split(paths.sep)
  return { projectId, file: file.join('/') }
}

export function addressForProjectDirectory(
  paths: Pick<IZooDesignStudioFS, 'resolve' | 'relative' | 'sep'>,
  path: string
): ProjectAddress {
  const mounted = mountedCloudPath(paths, path)
  return mounted?.projectId
    ? { type: 'cloud', projectId: mounted.projectId }
    : { type: 'local', path }
}
