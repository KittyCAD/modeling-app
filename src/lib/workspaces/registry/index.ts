import { contribute } from 'plankton'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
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

export default presets.map((candidate) =>
  contribute(workspaceDefinitionsFacet, () => candidate)
)
