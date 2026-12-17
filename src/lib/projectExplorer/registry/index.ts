import { createElement } from 'react'
import { contribute } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
const projectFilesArea: AreaContribution = {
  id: 'files',
  scope: 'project',
  label: 'Project Files',
  icon: 'folder',
  Component: ({ Files, active }) => createElement(Files, { active }),
}

export default [contribute(workspaceAreasFacet, () => projectFilesArea)]
