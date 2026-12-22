import type { Command } from '@src/lib/commandTypes'
import {
  descriptions,
  type Retrieval,
  retrieve,
  shouldSuggest,
} from '@src/lib/composer/retrieval'
import type {
  Documents,
  SemanticSearch,
} from '@src/lib/semanticSearch/registry/contract'
import { useEffect, useState } from 'react'

export function useSuggestions(
  search: SemanticSearch | undefined,
  text: string,
  commands: Command[]
) {
  // Inline hosts recreate options during rendering. Compare the actual search
  // inputs, and resolve returned indices against the current command objects.
  const catalog =
    search && commands.length && shouldSuggest(text)
      ? JSON.stringify(commands.map(descriptions))
      : ''
  const [result, show] = useState<{
    owner: SemanticSearch
    catalog: string
    text: string
    matches: Retrieval
  }>()
  useEffect(() => {
    if (!search || !catalog) return
    let live = true
    const timer = setTimeout(() => {
      const docs: Documents = JSON.parse(catalog)
      void retrieve(search, text, docs)
        .then((matches) => {
          if (live) show({ owner: search, catalog, text, matches })
        })
        .catch(() => {
          /* A missing index leaves fuzzy results available. */
        })
    }, 90)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [catalog, text, search])
  return result &&
    result.owner === search &&
    text === result.text &&
    result.catalog === catalog
    ? result.matches
    : undefined
}
