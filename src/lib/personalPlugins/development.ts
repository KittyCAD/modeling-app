import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { toProjectRelativePath } from '@src/lib/paths'
import type {
  PluginInstallations,
  InstallationTarget,
} from '@src/lib/personalPlugins/installations'
import type { PluginSession } from '@src/lib/personalPlugins/session'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import { reviewPlugin } from '@src/lib/personalPlugins/permissions'

/** Links select a live editor. They never authorize reading a path from disk. */
export function developmentLink(
  path: string | undefined,
  opening?: OpenProjectSession
) {
  if (!path || opening?.signal.aborted) return
  if (!opening) return path
  const project = opening.project.value
  if (project.version) return
  const root = project.contents.path
  const owner = project.storage
    ? 'cloud:' + project.storage.projectId
    : 'local:' + root
  return owner + ' / ' + toProjectRelativePath(root, path)
}

/** All placements review the same build. Reject actions after a rebuild or closure. */
export function reviewBuild(
  installations: PluginInstallations,
  session: PluginSession,
  source: PluginSource | undefined,
  current: () => boolean
) {
  return (approvedPermissions?: string) => {
    const permissions: readonly string[] =
      source?.manifest.permissions.permissions ?? []
    const supported = source?.manifest.permissions.kind === 'supported'
    const permissionKey = JSON.stringify([
      source?.manifest.id,
      source?.manifest.requires,
      source?.manifest.provides,
      source?.manifest.interfaces?.signature,
      [...permissions].sort(),
    ])
    const approved =
      permissions.length === 0 || approvedPermissions === permissionKey
    const missing = source && installations.checkRequirements(source)
    const conflict = source && installations.checkInstall(source)
    const canPreview = !!source && supported && approved && !missing
    const canInstall =
      canPreview &&
      !conflict &&
      installations.settings.ready.value &&
      !installations.settings.busy.value
    const installed = installations.settings.entries.value.find(
      (entry) => entry.installation.pluginId === source?.manifest.id
    )
    const installedMode = installed?.installation.source.kind

    return {
      permissions,
      supported,
      permissionKey,
      approved,
      canPreview,
      canInstall,
      installedMode,
      conflict,
      missing,
      installedEnabled: installed?.installation.enabled,
      installedStatus: installed?.status,
      ready: installations.settings.ready.value,
      busy: installations.settings.busy.value,
      issue: installations.settings.error.value,

      async preview() {
        if (source && canPreview && !conflict && current()) {
          const review = reviewPlugin(source, new Set(permissions))
          if (review.kind === 'approved') await session.start(review)
        }
      },
      async install(target: InstallationTarget) {
        if (!source || !canInstall || !current()) return
        await session.stop()
        if (current())
          await installations.install(source, target, new Set(permissions))
      },
    }
  }
}
export type ReviewBuild = ReturnType<typeof reviewBuild>
