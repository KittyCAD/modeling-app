import { PROJECT_IMAGE_NAME } from '@src/lib/constants'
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
  // The API trims upload paths and skips empty and current-directory components.
  const wirePath = normalizeRelativePath(path).trim()
  const components = webSafePathSplit(wirePath).filter(
    (component) => component !== '' && component !== '.'
  )
  return components.length === 1 && components[0] === PROJECT_IMAGE_NAME
}

export function isExcludedProjectPath(targetPath: string) {
  return webSafePathSplit(normalizeProjectPath(targetPath)).some((part) =>
    EXCLUDED_PROJECT_PATH_PARTS.has(part)
  )
}
