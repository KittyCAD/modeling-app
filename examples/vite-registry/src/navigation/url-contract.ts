import { contract, facet } from '../core/architecture.ts'

export type ViewId = 'landing' | 'workspace'
type UrlLoader = (url: URL) => ViewId | undefined
type UrlPublisher = (view: ViewId, url: URL) => URL

export const viewUrl = contract({
  loaders: facet((loaders: readonly UrlLoader[]) => (url: URL): ViewId => {
    for (const load of loaders) {
      const view = load(url)
      if (view) return view
    }
    return 'landing'
  }),
  publishers: facet((publishers: readonly UrlPublisher[]) => (view: ViewId, url: URL): URL =>
    publishers.reduce((candidate, publish) => publish(view, candidate), url),
  ),
})
