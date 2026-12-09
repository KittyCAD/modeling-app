import { useSignals } from '@preact/signals-react/runtime'
import { APP_NAME } from '@src/lib/constants'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { renderAppHeaderItems } from '@src/lib/appHeader/appHeaderItems'
import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'
import { useApp } from '@src/lib/boot'

interface AppHeaderProps {
  className?: string
  enableMenu?: boolean
  style?: React.CSSProperties
}

export const AppHeader = ({
  className = '',
  style,
  enableMenu = false,
}: AppHeaderProps) => {
  useSignals()
  const app = useApp()
  return (
    <AppHeaderView
      start={renderAppHeaderItems(
        app.registry.observe(appHeaderStartItemsFacet).value,
        [
          {
            id: 'app.title',
            content: !enableMenu && (
              <span className="hidden self-center px-2 text-sm lg:block">
                {APP_NAME}
              </span>
            ),
          },
        ]
      )}
      end={renderAppHeaderItems(
        app.registry.observe(appHeaderEndItemsFacet).value,
        []
      )}
      className={className}
      style={style}
    />
  )
}
