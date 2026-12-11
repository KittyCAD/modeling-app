import type { ToggleSetting } from '../settings/contract.ts'

export const showCanvasGrid: ToggleSetting = {
  id: 'workspace.canvas-grid',
  group: 'Workspace',
  label: 'Show canvas grid',
  defaultValue: true,
}
