import { createElement } from 'react'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
export const projectFilesArea: AreaContribution = {
  id: 'files',
  scope: 'project',
  label: 'Project Files',
  icon: 'folder',
  Component: ({ Files, active }) => createElement(Files, { active }),
}
