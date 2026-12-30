import { computed } from '@preact/signals-core'
import { DfmInspector } from '@src/lib/dfm/DfmInspector'
import { reviewTarget } from '@src/lib/dfm/featureReport'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorsService } from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const inspectorId = 'dfm.inspector'
const workspace: WorkspaceCandidate = {
  priority: -1,
  workspace: {
    id: 'dfm',
    label: 'DfM',
    defaultScope: 'project',
    defaultVersion: 1,
    fileRules: [{ kind: 'extension', extension: '.kcl' }],
    layout: {
      kind: 'split',
      id: 'dfm',
      direction: 'horizontal',
      sizes: [21, 33, 21, 25],
      children: [
        area('code', 'file', 'editors.code'),
        area('modeling-scene', 'file', 'kcl.modeling'),
        area(inspectorId, 'file'),
        // Project workspaces otherwise open Zookeeper as a fourth column.
        area('ttc', 'project', 'ttc', true),
      ],
    },
  },
}

const inspector = factory({
  dependencies: {
    editors: observeService(editorsService),
    views: observeService(modelingViewContextsService),
  },
  create({ editors, views }) {
    const inspectorArea = defineEditorArea(({ instance }) =>
      computed(() => {
        const target =
          editors.current.value?.areaTarget(instance.id, 'kcl.modeling') ??
          instance
        return reviewTarget(views.current.value?.value.get(target))
      })
    )({
      id: inspectorId,
      label: 'DfM Inspector',
      icon: 'bug',
      matches: '.kcl',
      priority: -200,
      Component: DfmInspector,
    })
    return { items: [contribute(workspaceAreasFacet, () => inspectorArea)] }
  },
})

export default withUserFeature(
  [inspector, contribute(workspaceDefinitionsFacet, () => workspace)],
  'dfm_review'
)
