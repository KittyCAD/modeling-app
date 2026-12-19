import { contract, Facet } from 'plankton'

export interface FactoryJob {
  id: string
  title: string
  status: string
  createdAt?: string
  updatedAt?: string
  tone?: 'active' | 'pending' | 'complete'
}

// Providers own the account, order and lifetime of the jobs shown in Manufacturing.
export const {
  libraryProjectWorkspaceFacet,
  factoryJobsFacet,
  factoryJobsNoticeFacet,
} = contract({
  // A workspace can keep project opens in its own layout while browsing Libraries.
  libraryProjectWorkspaceFacet: new Facet<
    string | undefined,
    string | undefined
  >('home.libraryProjectWorkspace', (items) => items.find(Boolean)),
  factoryJobsNoticeFacet: new Facet<string | undefined, string | undefined>(
    'home.factoryJobsNotice',
    (items) => items.find(Boolean)
  ),
  factoryJobsFacet: new Facet<readonly FactoryJob[], readonly FactoryJob[]>(
    'home.factoryJobs',
    (items) => items.flat()
  ),
})
