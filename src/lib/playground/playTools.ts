import {
  isPortalId,
  isPortalProjectName,
  type PlayTools,
} from '@src/lib/playground/agentProtocol'
import pinewaterTools from '@src/lib/playground/standalone/play.json'
import { isArray, isRecord } from '@src/lib/utils'

export { pinewaterTools }

export function isLakeGame(files: Record<string, string>) {
  return !!(
    files['game.ts']?.includes('openScene(') &&
    files['workbench.ts'] &&
    files['world.ts']
  )
}

function label(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim().length > 0 && value.length <= 256
  )
}

// Metadata is optional. Bad menu data should never block a game from opening.
export function playTools(files: Record<string, string>): PlayTools {
  if (!Object.hasOwn(files, 'play.json')) {
    // Old lake revisions predate the manifest. Replacing the entry point
    // retires those menus even if the project still contains the old files.
    return isLakeGame(files) ? pinewaterTools : {}
  }
  let data: unknown
  try {
    data = JSON.parse(files['play.json'])
  } catch {
    return {}
  }
  if (!isRecord(data)) return {}
  const tools: PlayTools = {}
  if (files['portals.json']) {
    try {
      const portals: unknown = JSON.parse(files['portals.json'])
      if (isRecord(portals)) {
        for (const [id, entry] of Object.entries(portals)) {
          if (
            !isPortalId(id) ||
            !isRecord(entry) ||
            !isPortalProjectName(entry.project)
          )
            continue
          tools.portalProjects ??= {}
          tools.portalProjects[id] = entry.project
        }
      }
    } catch {
      // A malformed portal list should not remove the other game controls.
    }
  }
  if (data.objects === true) tools.objects = true
  if (isArray(data.controls)) {
    tools.controls = data.controls.filter(label).slice(0, 24)
  }
  if (isArray(data.travel)) {
    const travel = new Map<string, string>()
    for (const item of data.travel) {
      if (isRecord(item) && label(item.id) && label(item.label)) {
        travel.set(item.id, item.label)
        if (travel.size === 48) break
      }
    }
    tools.travel = Array.from(travel, ([id, label]) => ({ id, label }))
  }
  return tools
}
