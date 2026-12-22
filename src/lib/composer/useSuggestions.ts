import type { Command } from '@src/lib/commandTypes'
import {
  descriptions,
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
  return useSearch(search, text, catalog, retrieve, 90)
}

function useSearch<T>(
  search: SemanticSearch | undefined,
  text: string,
  catalog: string,
  match: (search: SemanticSearch, query: string, docs: Documents) => Promise<T>,
  delay: number,
  identity = catalog
) {
  const [result, show] = useState<{
    owner: SemanticSearch
    identity: string
    catalog: string
    text: string
    matches: T
  }>()
  useEffect(() => {
    if (!search || !catalog) return
    let live = true
    const timer = setTimeout(() => {
      const docs: Documents = JSON.parse(catalog)
      void match(search, text, docs)
        .then((matches) => {
          if (live) show({ owner: search, identity, catalog, text, matches })
        })
        .catch(() => {
          /* A missing index leaves fuzzy results available. */
        })
    }, delay)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [catalog, identity, text, search, match, delay])
  return result &&
    result.owner === search &&
    text === result.text &&
    result.identity === identity &&
    result.catalog === catalog
    ? result.matches
    : undefined
}
