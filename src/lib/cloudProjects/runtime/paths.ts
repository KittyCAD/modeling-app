import { PROJECT_ARTIFACTS_DIR, PROJECT_IMAGE_NAME } from '@src/lib/constants'
import { webSafePathSplit } from '@src/lib/pathUtils'

export const CLOUD_PROJECT_ROOT = '/__zoo_cloud__'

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

export function isRootProjectThumbnailPath(path: string) {
  return normalizeRelativePath(path) === PROJECT_IMAGE_NAME
}

export function isProjectArtifactPath(relativePath: string) {
  const path = normalizeRelativePath(relativePath)
  return (
    path === PROJECT_ARTIFACTS_DIR ||
    path.startsWith(`${PROJECT_ARTIFACTS_DIR}/`)
  )
}

export function isExcludedProjectPath(targetPath: string) {
  return (
    isProjectArtifactPath(targetPath) ||
    webSafePathSplit(normalizeProjectPath(targetPath)).some((part) =>
      EXCLUDED_PROJECT_PATH_PARTS.has(part)
    )
  )
}
