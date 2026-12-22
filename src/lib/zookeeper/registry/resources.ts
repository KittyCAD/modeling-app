import { factory, contribute } from 'plankton'
import { personalStorage } from '@src/lib/resources/registry/personal'
import {
  personalCollection,
  personalCollectionsFacet,
} from '@src/lib/resources/registry/contract'
import { conversationsNamespace } from '@src/lib/zookeeper/personalHistory'

export const personalResources = factory({
  key: 'zookeeper.personalResources',
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const conversations = personalCollection(
      collection,
      conversationsNamespace,
      'Conversations'
    )
    return {
      items: [contribute(personalCollectionsFacet, () => conversations)],
    }
  },
})
