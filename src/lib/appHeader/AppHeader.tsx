import { APP_NAME } from '@src/lib/constants'
import { AppHeaderView } from '@src/lib/appHeader/AppHeaderView'

interface AppHeaderProps {
  className?: string
  enableMenu?: boolean
  style?: React.CSSProperties
  nativeFileMenuCreated: boolean
}

export const AppHeader = ({
  className = '',
  style,
  enableMenu = false,
  nativeFileMenuCreated,
}: AppHeaderProps) => {
  return (
    <AppHeaderView
      startItems={[
        {
          id: 'app.title',
          content: !enableMenu && (
            <span className="hidden self-center px-2 text-sm lg:block">
              {APP_NAME}
            </span>
          ),
        },
      ]}
      className={className}
      nativeFileMenuCreated={nativeFileMenuCreated}
      style={style}
    />
  )
}
