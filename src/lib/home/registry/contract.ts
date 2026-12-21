import { contract, Facet } from 'plankton'

export const { libraryProjectWorkspaceFacet } = contract({
  // A workspace can keep project opens in its own layout while browsing Libraries.
  libraryProjectWorkspaceFacet: new Facet<
    string | undefined,
    string | undefined
  >('home.libraryProjectWorkspace', (items) => items.find(Boolean)),
})
