import type { App } from '@src/lib/app'
import fsZds from '@src/lib/fs-zds'
import type { PluginProjectFiles } from '@src/lib/personalPlugins/InstallPluginFromFile'
import { matchesPluginSource } from '@src/lib/personalPlugins/source'
import type { ReadonlySignal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { listImportableProjectFiles } from '@src/lib/projectSession/projectTree'

function pluginPaths(tree: Parameters<typeof listImportableProjectFiles>[0]) {
  return listImportableProjectFiles(tree, ['ts', 'js'])
    .filter((src) => matchesPluginSource({ src }))
    .sort((a, b) => a.localeCompare(b))
}

/** Capture the opening that owns Settings. A later project at the same path
 * must never supply bytes or inherit a pending review from this opening. */
export function pluginProjectFiles(
  app: Pick<App, 'projectSignal'>,
  root: string | undefined,
  current?: ReadonlySignal<OpenProjectSession | undefined>
): PluginProjectFiles | undefined {
  if (!root) return
  if (current) {
    const session = current.value
    if (!session || session.signal.aborted) return
    const tree = session.project.value.contents
    if (tree.path !== root) return
    return {
      paths: pluginPaths(tree),
      read: (path) => session.files.read(path),
      isCurrent: () => !session.signal.aborted && current.peek() === session,
    }
  }

  // Only the legacy file route still owns an absolute-path text reader.
  const project = app.projectSignal.value
  const tree = project?.projectIORefSignal.value
  if (!project || tree?.path !== root) return
  return {
    paths: pluginPaths(tree),
    read: (path) => project.textFileIO.read(fsZds.join(root, path)),
    isCurrent: () =>
      app.projectSignal.peek() === project &&
      project.projectIORefSignal.peek().path === root,
  }
}
