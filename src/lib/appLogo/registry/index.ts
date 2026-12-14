import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { appHeaderLeftItemsFacet } from '@src/registry/contracts/appHeader'
import { contribute } from 'plankton'

export default contribute(
  appHeaderLeftItemsFacet,
  () => ({ id: 'app.home', order: -100, Component: AppLogoLink }),
  { key: 'app.home' }
)
