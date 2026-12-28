import { parseCloudProjectId } from '@src/lib/cloudProjects/projectId'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import { mountedCloudPath } from '@src/lib/cloudProjects/runtime/paths'
import fsZds from '@src/lib/fs-zds'
import { webSafePathSplit } from '@src/lib/pathUtils'
import {
  getRelativePathIfContained,
  normalizeFilesystemPathForComparison,
} from '@src/lib/paths'
import { getProjectLibraryOwnership } from '@src/lib/projectLibraryOwnership'
import { projectRoute, PATHS } from '@src/lib/navigation/paths'
import { type Load, redirect } from '@src/lib/navigation/navigation'

/** Old bookmarks identify a mounted file, a local directory or a cloud API ID.
 * Resolve only the destination. The canonical loader owns auth, settings and IO.
 */
export const redirectFileBookmark =
  (libraries: () => readonly ProjectLibrarySetting[]): Load =>
  async ({ url }) => {
    const [, , encoded, child] = webSafePathSplit(url.pathname)
    const original = decodeURIComponent(encoded ?? '')
    const target = original.replace(/^local:/, '')
    if (!target || target === '/browser' || target.startsWith('/browser/'))
      return redirect(PATHS.HOME)
    const { searchParams: query, hash } = url
    const dialog =
      child === 'settings' || child === 'telemetry' ? '/' + child : ''
    const mounted = mountedCloudPath(target)
    let route: string
    if (mounted !== undefined || !/^(?:[a-z]:)?[\\/]/i.test(target)) {
      const id = parseCloudProjectId(
        mounted?.projectId ?? target.replace(/^cloud:/, '')
      )
      if (!id || original.startsWith('local:')) return redirect(PATHS.HOME)
      route = projectRoute({ type: 'cloud', projectId: id })
      if (mounted?.file) query.set('file', mounted.file)
    } else {
      const library = await getProjectLibraryOwnership(libraries(), target)
      const root = library?.libraryPath
      const project =
        root && getRelativePathIfContained(root, target)?.split(fsZds.sep)[0]
      // Within a library the first directory owns every nested file.
      // Outside one, an old KCL link identifies its parent directory.
      const projectPath =
        root && project
          ? fsZds.join(root, project)
          : fsZds.extname(target) === '.kcl'
            ? fsZds.dirname(target)
            : target
      route = projectRoute({ type: 'local', path: projectPath })
      if (
        normalizeFilesystemPathForComparison(projectPath) !==
        normalizeFilesystemPathForComparison(target)
      )
        query.set('file', fsZds.relative(projectPath, target))
    }
    const search = query.toString()
    return redirect(route + dialog + (search ? '?' + search : '') + hash)
  }
