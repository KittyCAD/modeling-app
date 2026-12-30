import { computed } from '@preact/signals-core'
import { DfmInspector } from '@src/lib/dfm/DfmInspector'
import { reviewTarget } from '@src/lib/dfm/featureReport'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorsService } from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'

const inspector = factory({
  dependencies: {
    editors: observeService(editorsService),
    views: observeService(modelingViewContextsService),
  },
  create({ editors, views }) {
    const area = defineEditorArea(({ instance }) =>
      computed(() => {
        const target =
          editors.current.value?.areaTarget(instance.id, 'kcl.modeling') ??
          instance
        return reviewTarget(views.current.value?.value.get(target))
      })
    )({
      id: 'dfm.inspector',
      label: 'DfM Inspector',
      icon: 'bug',
      matches: '.kcl',
      priority: -200,
      Component: DfmInspector,
    })
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})

export default withUserFeature(inspector, 'dfm_review')
