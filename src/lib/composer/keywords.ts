import type { SemanticSearch } from '@src/lib/semanticSearch/registry/contract'

const stop = new Set(
  'the and with for from can you please that this into make could would'.split(
    ' '
  )
)
function terms(text: string) {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
      .filter((word) => !stop.has(word))
      .map((word) => word.replace(/(ings?|ed|s)$/, ''))
  )
}

/** Distinctive terms outrank words shared across the command catalog.
 * Small skill libraries lack frequency evidence, so require multiple matches. */
export const keywords: SemanticSearch = {
  async score(query, documents) {
    const wanted = terms(query)
    const counts = new Map<string, number>()
    const matches = documents.map((doc) => {
      const found = [...terms(doc.join(' '))].filter((word) => wanted.has(word))
      for (const word of found) counts.set(word, (counts.get(word) ?? 0) + 1)
      return found
    })
    return matches.map((found) => {
      const weight = found.reduce(
        (sum, word) =>
          sum +
          Math.log2((documents.length + 1) / ((counts.get(word) ?? 0) + 1)),
        0
      )
      return Math.max(
        weight / (2 + weight),
        documents.length <= 4 && found.length >= 2 ? 0.75 : 0
      )
    })
  },
}
