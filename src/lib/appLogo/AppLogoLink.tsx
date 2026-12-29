import { Logo } from '@src/components/Logo'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import { newHomeTab } from '@src/lib/workspaces/tabs'
import { Link } from '@src/lib/navigation/NavigationView'

export function AppLogoLink() {
  return (
    <div
      data-app-logo=""
      className="relative z-10 group/home shrink-0 [-webkit-app-region:no-drag]"
    >
      <Link
        {...newHomeTab}
        aria-label="Projects"
        data-testid="app-logo"
        className="grid h-full place-content-center rounded-md p-1.5 text-default hover:bg-3 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <Logo
          data-onboarding-id="app-logo"
          className="h-4 w-auto text-default"
        />
      </Link>
      <HeaderTooltip position="bottom-left">Open a new Home tab</HeaderTooltip>
    </div>
  )
}
