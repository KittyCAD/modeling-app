import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { listProjectFiles } from '@src/lib/projectSession/next/fileTree'
import type { ProjectDirectory } from '@src/lib/projectSession/next/types'

/** Resolve a preview link only within the selected project's recorded file tree. */
export function resolveProjectTextLink(
  src: string | undefined,
  href: string,
  root: ProjectDirectory
) {
  if (!src || /^(?:[a-z][a-z\d+.-]*:|\/|\\|#|\?)/i.test(href)) {
    return undefined
  }
  let relative: string
  try {
    relative = decodeURIComponent(href.split('#', 1)[0])
  } catch {
    return undefined
  }
  if (!/\.(?:md|json|kcl)$/i.test(relative)) {
    return undefined
  }
  if (!getRelativePathIfContained(root.path, src)) return undefined
  const path = fsZds.join(fsZds.dirname(src), relative)
  if (!getRelativePathIfContained(root.path, path)) return undefined
  return listProjectFiles(root.children).find((file) => file.path === path)
    ?.path
}
