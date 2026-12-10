import { isDesktop } from '@src/lib/isDesktop'
import {
  defineEngineSceneViewExtension,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute } from 'plankton'
import { DfmReview } from './DfmReview'
import { DFM_REVIEW_PLUGIN_ID } from './ipc'

const reviewExtension = defineEngineSceneViewExtension({
  id: DFM_REVIEW_PLUGIN_ID,
  zone: 'right',
  order: -100,
  wrapperClassName: 'mr-2 min-h-0',
  Component: DfmReview,
  shouldRegister: ({ modelingState }) => modelingState.matches('idle'),
})

export default import.meta.env.VITE_ZDS_DFM_RUNNER && isDesktop()
  ? createZdsPlugin({
      id: DFM_REVIEW_PLUGIN_ID,
      title: 'DfM Review',
      description:
        'Review machining features and CNC findings for a solid body.',
      items: [
        contribute(engineSceneViewExtensionsFacet, () => reviewExtension),
      ],
    })
  : undefined
