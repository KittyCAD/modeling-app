import { useSignals } from '@preact/signals-react/runtime'
import { isDesktop } from '@src/lib/isDesktop'
import { zookeeperDraftService } from '@src/lib/zookeeper/registry/contract'
import {
  type EngineSceneViewExtensionProps,
  defineEngineSceneViewExtension,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { inputs, observeService } from '@src/registry/inputs'
import { contribute, factory as defineFactory } from 'plankton'
import { createElement } from 'react'
import { DfmReview } from './DfmReview'
import { DFM_REVIEW_PLUGIN_ID } from './ipc'

const zookeeperObservations = inputs({
  zookeeperDraftService: observeService(zookeeperDraftService),
})

const reviewExtension = defineFactory({
  key: 'dfm-review.panel',
  dependencies: { zookeeper: zookeeperObservations },
  create: ({ zookeeper }) => {
    function DfmReviewExtension(props: EngineSceneViewExtensionProps) {
      useSignals()
      const drafts = zookeeper.zookeeperDraftService.current.value
      return createElement(DfmReview, {
        ...props,
        prepareZookeeperDraft: drafts?.prepareForCurrentEditor,
      })
    }

    const extension = defineEngineSceneViewExtension({
      id: DFM_REVIEW_PLUGIN_ID,
      zone: 'right',
      order: -100,
      wrapperClassName: 'mr-2 min-h-0',
      Component: DfmReviewExtension,
      shouldRegister: ({ modelingState }) => modelingState.matches('idle'),
    })
    return {
      items: [contribute(engineSceneViewExtensionsFacet, () => extension)],
    }
  },
})

export default import.meta.env.VITE_ZDS_DFM_RUNNER && isDesktop()
  ? createZdsPlugin({
      id: DFM_REVIEW_PLUGIN_ID,
      title: 'DfM Review',
      description:
        'Review machining features and CNC findings for a solid body.',
      items: [reviewExtension],
    })
  : undefined
