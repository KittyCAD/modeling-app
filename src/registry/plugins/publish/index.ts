import { useSignals } from '@preact/signals-react/runtime'
import { PublishButton } from '@src/components/PublishButton'
import { AppContext } from '@src/lib/appContext'
import { appHeaderEndItemsFacet } from '@src/registry/contracts/appHeader'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, type InputOf } from 'plankton'
import { createElement, useContext } from 'react'

function PublishHeaderItem() {
  const app = useContext(AppContext)
  useSignals()
  if (!app?.projectSignal.value) {
    return null
  }
  return createElement(PublishButton, {
    app,
  })
}
const publishHeaderItem = [
  contribute(
    appHeaderEndItemsFacet,
    () =>
      ({
        id: 'publish.open',
        order: 100,
        Component: PublishHeaderItem,
      }) satisfies InputOf<typeof appHeaderEndItemsFacet>
  ),
]
const publish = createZdsPlugin({
  id: 'publish',
  title: 'Publish',
  description: 'Publish project controls.',
  items: [publishHeaderItem],
  defaultSetting: 'core',
})
export default publish
