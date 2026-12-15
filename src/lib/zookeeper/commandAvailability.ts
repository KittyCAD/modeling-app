import { cameraViewDefinitions } from '@src/lib/cameraViewCommands'
import type { Command } from '@src/lib/commandTypes'
import { commandKey } from '@src/lib/commandUtils'

const allowedWhileEditingLocked = new Set([
  ...cameraViewDefinitions.flatMap(({ id, legacyCommand }) => [
    legacyCommand,
    `kcl.camera.${id}`,
  ]),
  'zds.engineScene.captureScreenshot',
  'application:reset-layout',
  'application:export-project-zip',
  'project-session.archive',
  'settings:app.theme',
  'settings:textEditor.textWrapping',
  'settings:textEditor.blinkingCursor',
])

export function canUseCommandDuringZooKeeper(
  command: Command,
  editingLocked: boolean
) {
  return !editingLocked || allowedWhileEditingLocked.has(commandKey(command))
}
