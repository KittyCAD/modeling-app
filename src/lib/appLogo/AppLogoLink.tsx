import { Logo } from '@src/components/Logo'
import { HeaderTooltip } from '@src/lib/appHeader/HeaderTooltip'
import { PATHS } from '@src/lib/navigation/paths'
import { Link } from '@src/lib/navigation/NavigationView'

export function AppLogoLink() {
  return (
    <div
      data-app-logo=""
      className="relative z-10 group/home shrink-0 [-webkit-app-region:no-drag]"
    >
      <Link
        to={PATHS.HOME}
        aria-label="Projects"
        data-testid="app-logo"
        className="grid h-full place-content-center rounded-md p-1.5 text-default hover:bg-3 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <Logo
          data-onboarding-id="app-logo"
          className="h-4 w-auto text-default"
        />
      </Link>
      <HeaderTooltip position="bottom-left">Go home</HeaderTooltip>
    </div>
  )
}
