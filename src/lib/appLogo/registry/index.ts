import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { beforeAppLogoNavigateFacet } from '@src/lib/appLogo/registry/contract'
import { appHeaderLeftItemsFacet } from '@src/registry/contracts/appHeader'
import { observe } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'

export default factory({
  key: 'app-logo',
  dependencies: { beforeNavigate: observe(beforeAppLogoNavigateFacet) },
  create: ({ beforeNavigate }) => {
    function LogoHeaderItem() {
      return createElement(AppLogoLink, {
        onHomeNavigate: () => {
          for (const callback of beforeNavigate.value) callback()
        },
      })
    }

    return {
      items: [
        contribute(
          appHeaderLeftItemsFacet,
          () => ({ id: 'app.home', order: -100, Component: LogoHeaderItem }),
          { key: 'app.home' }
        ),
      ],
    }
  },
})
