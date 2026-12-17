import { fileTreeAutomation } from '@src/lib/projectExplorer/areaAutomation'
import { createElement } from 'react'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import {
  companionsFacet,
  type Companion,
} from '@src/lib/workspaces/registry/companions'

const projectFilesArea: AreaContribution = {
  id: 'files',
  zookeeper: fileTreeAutomation,
  scope: 'project',
  label: 'Project Files',
  icon: 'folder',
  Component: ({ Files, active }) => createElement(Files, { active }),
}

export default withProjectShellFeature(
  [
    contribute(workspaceAreasFacet, () => projectFilesArea),
    contribute(
      companionsFacet,
      (): Companion => ({
        id: 'files.project',
        scope: 'project',
        areaType: 'files',
        label: 'Project name',
        present: (opening) => ({
          icon: 'folder',
          label: opening.project.value.metadata.title,
          detail: 'Reveal Files',
        }),
      })
    ),
  ],
  'projectExplorer.areas'
)
