import { contract, Facet } from 'plankton'

export interface FactoryJob {
  id: string
  title: string
  status: string
  tone?: 'active' | 'pending' | 'complete'
}

export interface PersonalPlugin {
  id: string
  title: string
}

// Providers own the account, order and lifetime of the items shown on Homebase.
export const { factoryJobsFacet, personalPluginsFacet } = contract({
  factoryJobsFacet: new Facet<readonly FactoryJob[], readonly FactoryJob[]>(
    'home.factoryJobs',
    (items) => items.flat()
  ),
  personalPluginsFacet: new Facet<
    readonly PersonalPlugin[],
    readonly PersonalPlugin[]
  >('home.personalPlugins', (items) => items.flat()),
})
