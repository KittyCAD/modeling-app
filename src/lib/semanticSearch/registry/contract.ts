import { service } from 'plankton'

/** A document can have several independent descriptions. Scores follow input order. */
export type Documents = readonly (readonly string[])[]
export interface SemanticSearch {
  score: (query: string, documents: Documents) => Promise<readonly number[]>
}
export const semanticSearchService = service<SemanticSearch>('semanticSearch')
