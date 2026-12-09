import { useSignals } from '@preact/signals-react/runtime'
import { APP_NAME } from '@src/lib/constants'
import { useApp } from '@src/lib/boot'
import { isDesktop } from '@src/lib/isDesktop'
import { PATHS } from '@src/lib/paths'
import { accountMenuService } from '@src/lib/auth/registry/accountMenuContract'
import {
  appHeaderItemsFacet,
  appHeaderLeftItemsFacet,
} from '@src/registry/contracts/appHeader'
import styles from './AppHeader.module.css'

interface AppHeaderProps extends React.PropsWithChildren {
  className?: string
  enableMenu?: boolean
  style?: React.CSSProperties
  nativeFileMenuCreated: boolean
}

export const AppHeader = ({
  children,
  className = '',
  style,
  enableMenu = false,
  nativeFileMenuCreated,
}: AppHeaderProps) => {
  useSignals()
  const app = useApp()
  const AccountMenu = app.registry.optional(accountMenuService)?.Component
  const executingPath = app.project?.executingPathSignal.value?.value
  const absoluteFilePath = executingPath
    ? PATHS.FILE + '/' + encodeURIComponent(executingPath)
    : undefined
  const trafficLightsOffset = window.electron?.os.isMac ? 'ml-20' : ''
  const appHeaderItems = app.registry.observe(appHeaderItemsFacet).value
  const leftItems = [
    ...(enableMenu
      ? []
      : [
          {
            order: 0,
            content: (
              <span
                key="app.title"
                className="hidden self-center px-2 select-none cursor-default text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap lg:block"
                data-testid="project-name"
              >
                {APP_NAME}
              </span>
            ),
          },
        ]),
    ...app.registry
      .observe(appHeaderLeftItemsFacet)
      .value.map(({ id, order, Component }) => ({
        order: order ?? 0,
        content: <Component key={id} app={app} className="self-center" />,
      })),
  ]
  const appHeaderItemClassName =
    'relative inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-chalkboard-30 bg-chalkboard-10/80 px-1 text-chalkboard-100 hover:border-chalkboard-40 hover:bg-chalkboard-10 dark:border-chalkboard-70 dark:bg-chalkboard-100/50 dark:text-chalkboard-10 dark:hover:border-chalkboard-60 dark:hover:bg-chalkboard-100 focus-visible:outline-appForeground active:border-primary disabled:cursor-default disabled:opacity-70'

  return (
    <header
      id="app-header"
      data-testid="app-header"
      className={`w-full flex ${styles.header || ''} ${isDesktop() ? styles.desktopApp : ''} overlaid-panes sticky top-0 z-40 px-2 justify-between ${className || ''} bg-chalkboard-10 dark:bg-chalkboard-90 border-b border-chalkboard-30 dark:border-chalkboard-70`}
      data-native-file-menu={nativeFileMenuCreated}
      style={style}
    >
      <div
        className={`!no-underline flex min-w-0 gap-2 ${trafficLightsOffset}`}
      >
        {leftItems
          .toSorted((a, b) => a.order - b.order)
          .map(({ content }) => content)}
      </div>
      <div className="flex items-center gap-2 py-1.5 ml-auto">
        {children ||
          appHeaderItems.map(({ id, Component }) => (
            <Component key={id} app={app} className={appHeaderItemClassName} />
          ))}
        {AccountMenu && (
          <AccountMenu
            settingsBasePath={
              enableMenu ? (absoluteFilePath ?? PATHS.HOME) : PATHS.HOME
            }
          />
        )}
      </div>
    </header>
  )
}
