import { workspaceVisibility } from '@src/lib/workspaces/registry/visibility'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { contribute } from 'plankton'
import {
  workspaceShellFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
import {
  modeling,
  area,
  withFiles,
  withProjectDrawer,
} from '@src/lib/workspaces/presets'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
export const presets: readonly WorkspaceCandidate[] = [
  {
    workspace: {
      id: 'project',
      label: 'Project',
      defaultScope: 'project',
      defaultVersion: 1,
      layout: withProjectDrawer(withFiles(area('ttc', 'project'))),
    },
  },
  {
    matches: ({ available }) =>
      available?.some((area) => area.id === 'kcl.modeling') ?? false,
    workspace: {
      id: 'modeling',
      label: 'Modeling',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withProjectDrawer(modeling),
      fileRules: [
        { kind: 'language', id: 'kcl' },
        { kind: 'extension', extension: '.kcl' },
      ],
    },
  },
  {
    workspace: {
      id: 'code',
      label: 'Code',
      defaultScope: 'file',
      defaultVersion: 1,
      layout: withFiles(area('codeEditor', 'file', 'editors.code')),
    },
  },
]

export const workspaceItems = [
  workspaceVisibility,
  contribute(workspaceShellFacet, () => true),
  ...presets.map((candidate) =>
    contribute(workspaceDefinitionsFacet, () => candidate)
  ),
]

export default withUserFeature(
  workspaceItems,
  'zds_project_shell_refactor',
  'workspaces'
)
