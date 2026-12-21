import type { Workspace } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'

export const libraryView: Workspace = {
  id: 'home.library',
  label: 'Libraries',
  defaultScope: 'global',
  defaultVersion: 1,
  layout: area('home.libraries', 'global'),
}
