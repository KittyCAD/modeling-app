import type { IElectronAPI } from '@root/interface'
import { gitBranches } from '@src/lib/git/registry/branches'
import {
  type VersionHistoryContribution,
  VersionUnavailableError,
} from '@src/lib/versionControl/registry/contract'
import { versionHistoryProvider } from '@src/lib/versionControl/registry/provider'
import { createVersionMount } from '@src/lib/versionControl/versionMount'
import { factory } from 'plankton'

function gitHistory(
  git: IElectronAPI['gitVersions'],
  snapshots: ReturnType<typeof createVersionMount>,
  lifetime: AbortSignal,
  branches: (
    path: string
  ) => { owner: string; switchBranch: () => void } | undefined
): VersionHistoryContribution {
  return {
    id: 'git',
    label: 'Git',
    bind(project) {
      if (project.type !== 'local') return
      const { path } = project
      return {
        history: {
          ...(!project.versionId && branches(path)),
          viewing: project.versionId,
          async list(cursor, signal) {
            const request = AbortSignal.any([signal, lifetime])
            request.throwIfAborted()
            const page = await git.list(path, cursor)
            request.throwIfAborted()
            return page
          },
          destination: (versionId) => ({
            scope: 'project',
            project: { kind: 'local', path, versionId },
          }),
        },
        async open(id, signal) {
          signal.throwIfAborted()
          lifetime.throwIfAborted()
          const files = await git.read(path, id)
          const snapshot = await snapshots.open(
            signal,
            lifetime,
            (memory, root) => {
              if ('unsupportedLfsFile' in files)
                return Promise.reject(
                  new VersionUnavailableError(
                    `Cannot open this version because ${files.unsupportedLfsFile} uses Git LFS.`
                  )
                )
              const entries = files.map(({ relativePath, data }) => ({
                path: memory.join(root, relativePath),
                data,
              }))
              memory.replaceDirectory(root, entries)
            }
          )
          return { ...snapshot, label: id.slice(0, 8) }
        },
      }
    },
  }
}

export default factory({
  key: 'git',
  dependencies: { branches: gitBranches },
  create({ branches }) {
    const electron = globalThis.window?.electron
    if (!electron?.gitVersions || !branches) return {}
    const lifetime = new AbortController()
    const snapshots = createVersionMount(electron.path, '/__zoo_git_versions__')
    const provider = gitHistory(
      electron.gitVersions,
      snapshots,
      lifetime.signal,
      branches
    )
    return {
      items: versionHistoryProvider(provider, snapshots.mount),
      dispose() {
        lifetime.abort()
        return snapshots.dispose()
      },
    }
  },
})
