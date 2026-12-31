import fsZds from '@src/lib/fs-zds'
import {
  getContainedRelativePath,
  isPrivateProjectPath,
} from '@src/lib/fileSystem/pathContainment'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import { webSafePathSplit, webSafeJoin } from '@src/lib/pathUtils'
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
  if (isPrivateProjectPath(targetPath)) return true
  return webSafePathSplit(normalizeProjectPath(targetPath)).some((part) =>
    EXCLUDED_PROJECT_PATH_PARTS.has(part)
  )
}

export const CLOUD_MOUNT_ROOT = '/__zoo_cloud__'

/** File-only operations and old bookmarks can refer to a mounted project or one of its files. */
export function mountedCloudPath(path: string) {
  const relative = getContainedRelativePath(
    { relative: fsZds.relative, sep: fsZds.sep },
    fsZds.resolve(CLOUD_MOUNT_ROOT),
    path
  )
  if (relative === undefined) return undefined
  const [projectId, ...file] = relative.split(fsZds.sep)
  return { projectId, file: webSafeJoin(file) }
}

export function addressForProjectDirectory(path: string): ProjectAddress {
  const mounted = mountedCloudPath(path)
  return mounted?.projectId
    ? { type: 'cloud', projectId: mounted.projectId }
    : { type: 'local', path }
}
