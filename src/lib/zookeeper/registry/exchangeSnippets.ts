import { Facet } from 'plankton'

export interface ZookeeperExchangeSnippet {
  requestLabel: string
  /** Called with undefined while streaming. An undefined label keeps the normal response. */
  responseLabel?: (completedText?: string) => string | undefined
}

/** Match a persisted user prompt so live exchanges and conversation history use the same labels. */
export type ZookeeperSnippetProvider = (
  prompt: string
) => ZookeeperExchangeSnippet | undefined

export const zookeeperExchangeSnippetsFacet = new Facet<
  ZookeeperSnippetProvider,
  readonly ZookeeperSnippetProvider[]
>('zookeeper.exchangeSnippets', (providers) => providers)
