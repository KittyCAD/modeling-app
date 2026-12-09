import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { appLogoService } from '@src/lib/appLogo/registry/contract'
import { provide } from 'plankton'

export default provide(appLogoService, { Component: AppLogoLink })
