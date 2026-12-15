import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { contribute } from 'plankton'

export default contribute(
  appHeaderStartItemsFacet,
  () => ({ id: 'app.home', order: -100, Component: AppLogoLink }),
  { key: 'app.home' }
)
