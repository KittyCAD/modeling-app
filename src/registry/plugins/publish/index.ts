import { useSignals } from '@preact/signals-react/runtime'
import { PublishButton } from '@src/components/PublishButton'
import { ProjectPublishHeaderItem } from '@src/lib/projectSession/next/ProjectPublishHeaderItem'
import type { AppHeaderItemProps } from '@src/registry/contracts/appHeader'
import { appHeaderEndItemsFacet } from '@src/registry/contracts/appHeader'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { contribute, type InputOf } from 'plankton'
import { createElement } from 'react'

function PublishHeaderItem({ app, context }: AppHeaderItemProps) {
  useSignals()
  if (context.type === 'project')
    return createElement(ProjectPublishHeaderItem, {
      app,
      session: context.session,
      instance: context.activeView,
    })
  if (!app.projectSignal.value) {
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
