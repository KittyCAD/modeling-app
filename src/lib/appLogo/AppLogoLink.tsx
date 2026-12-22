import { Logo } from '@src/components/Logo'
import Tooltip from '@src/components/Tooltip'
import { PATHS } from '@src/lib/paths'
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
      <Tooltip
        position="bottom-left"
        hoverDelayMs={450}
        wrapperClassName="!py-1"
        contentClassName="!rounded-[5px] !px-1.5 !py-0.5 text-xs !filter-none"
      >
        Go home
      </Tooltip>
    </div>
  )
}
