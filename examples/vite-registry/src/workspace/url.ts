import { contribute, factory } from '../core/architecture.ts'
import { viewUrl } from '../navigation/url-contract.ts'
import { workspaceView } from './view-descriptor.ts'

const hash = `#${workspaceView.id}`

export const workspaceUrl = factory({
  create: () => ({
    exports: undefined,
    items: [
      contribute(viewUrl.loaders, (url) =>
        url.hash === hash ? workspaceView.id : undefined,
      ),
      contribute(viewUrl.publishers, (view, current) => {
        const next = new URL(current)
        if (view === workspaceView.id) next.hash = hash
        else if (next.hash === hash) next.hash = ''
        return next
      }),
    ],
  }),
})
