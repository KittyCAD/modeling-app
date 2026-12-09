import { contract, Facet } from 'plankton'

export const appLogoContract = contract({
  beforeAppLogoNavigateFacet: new Facet<() => void, readonly (() => void)[]>(
    'app-logo.before-navigate',
    (callbacks) => callbacks
  ),
})

export const { beforeAppLogoNavigateFacet } = appLogoContract
