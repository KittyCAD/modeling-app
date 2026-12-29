import {
  AccountDetailsContext,
  accountMenuItemClassName,
} from '@src/lib/appHeader/AccountDetailsContext'
import { Popover } from '@headlessui/react'
import type { UserResponse } from '@kittycad/lib'
import type { ActionButtonProps } from '@src/components/ActionButton'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import env from '@src/env'
import usePlatform from '@src/hooks/usePlatform'
import type { AccountMenuLink } from '@src/lib/auth/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import type { AccountSettingsSection } from '@src/lib/settings/registry/accountSettings'
import { reportRejection } from '@src/lib/trap'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { useContext, useMemo, useState } from 'react'

const UserSidebarMenu = ({
  user,
  links = [],
  hasMultipleEnvironments = false,
  onSignOut,
  onSignOutAll,
  onOpenSettings,
  onOpenAccount,
}: {
  user?: UserResponse
  links?: readonly AccountMenuLink[]
  hasMultipleEnvironments?: boolean
  onSignOut: () => void
  onSignOutAll: () => void
  onOpenAccount: () => void
  onOpenSettings: (section: AccountSettingsSection) => void
}) => {
  const details = useContext(AccountDetailsContext)
  const platform = usePlatform()
  const displayedName = getDisplayName(user)
  const [imageLoadFailed, setImageLoadFailed] = useState(false)
  const fullEnvironmentName = env().VITE_ZOO_BASE_DOMAIN
  // Do not show the environment items on web
  const hideEnvironmentItems = !isDesktop()

  // We filter this memoized list so that no orphan "break" elements are rendered.
  const userMenuItems = useMemo<(ActionButtonProps | 'break')[]>(
    () =>
      [
        {
          id: 'account',
          Element: 'button',
          onClick: onOpenAccount,
          children: 'Manage Zoo account',
        },
        {
          id: 'settings',
          Element: 'button',
          children: (
            <>
              <span className="flex-1">User settings</span>
              <kbd className="hotkey">{`${platform === 'macos' ? '⌘' : 'Ctrl'}${
                isDesktop() ? '' : '⬆'
              },`}</kbd>
            </>
          ),
          'data-testid': 'user-settings',
          onClick: () => onOpenSettings('user'),
        },
        {
          id: 'keybindings',
          Element: 'button',
          children: 'Keyboard shortcuts',
          onClick: () => onOpenSettings('keybindings'),
        },
        'break',
        ...[
          [
            'request-feature',
            'Request a feature',
            'https://github.com/KittyCAD/modeling-app/discussions',
          ],
          [
            'report-bug',
            'Report a bug',
            'https://github.com/KittyCAD/modeling-app/issues/new/choose',
          ],
          ['community', 'Ask the community', 'https://discord.gg/JQEpHR7Nt2'],
          ['kcl-lang', 'KCL docs', withSiteBaseURL('/docs/kcl-lang')],
          [
            'kcl-samples',
            'KCL code samples',
            withSiteBaseURL('/docs/kcl-samples'),
          ],
          [
            'release-notes',
            'Release notes',
            'https://github.com/KittyCAD/modeling-app/releases',
          ],
        ].map(([id, label, to]) => ({
          id,
          Element: 'externalLink' as const,
          className: '',
          to,
          children: (
            <>
              <span className="flex-1">{label}</span>
              <CustomIcon
                name="link"
                aria-hidden
                className="w-3 h-3 text-chalkboard-70 dark:text-chalkboard-40"
              />
            </>
          ),
        })),
        {
          id: 'check-for-updates',
          Element: 'button',
          className: isDesktop() ? '' : 'hidden',
          onClick: () => {
            window.electron?.appCheckForUpdates().catch(reportRejection)
          },
          children: <span className="flex-1">Check for updates</span>,
        },
      ].filter(
        (props) =>
          props === 'break' ||
          (typeof props !== 'string' && !props.className?.includes('hidden'))
      ) as (ActionButtonProps | 'break')[],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
    [platform, onOpenAccount, onOpenSettings]
  )
  const signOutItems: (ActionButtonProps & { 'data-testid': string })[] = [
    {
      id: 'sign-out',
      Element: 'button',
      'data-testid': 'user-sidebar-sign-out',
      children: (
        <span>
          Sign out{hideEnvironmentItems ? '' : ` of ${fullEnvironmentName}`}
        </span>
      ),
      onClick: onSignOut,
    },
  ]
  if (!hideEnvironmentItems && hasMultipleEnvironments)
    signOutItems.push({
      id: 'sign-out-all',
      Element: 'button',
      'data-testid': 'user-sidebar-sign-out',
      children: <span>Sign out of all environments</span>,
      onClick: onSignOutAll,
    })

  // This image host goes down sometimes. We will instead rewrite the
  // resource to be a local one.
  const avatar =
    user?.image === 'https://placekitten.com/200/200' ? '/cat.jpg' : user?.image

  // Fallback logic for displaying user's "name":
  // 1. user.name
  // 2. user.first_name + ' ' + user.last_name
  // 3. user.first_name
  // 4. user.email
  function getDisplayName(user?: UserResponse) {
    if (!user) return null
    if (user.name) return user.name
    if (user.first_name) {
      if (user.last_name) return user.first_name + ' ' + user.last_name
      return user.first_name
    }
    return user.email
  }

  function renderItem(
    { id, children, ...rest }: ActionButtonProps,
    close: () => void
  ) {
    // Let the action's click run before unmounting its menu.
    return (
      <li key={id} className="contents" onClick={() => close()}>
        <ActionButton {...rest} className={accountMenuItemClassName}>
          {children}
        </ActionButton>
      </li>
    )
  }

  return (
    <Popover className="relative grid">
      <Popover.Button
        className="m-0 relative group/avatar border-0 w-fit min-w-max p-0 rounded-sm focus-visible:outline-2 hover:bg-transparent"
        data-testid="user-sidebar-toggle"
      >
        <div className="flex items-center">
          <div className="avatar">
            {avatar && !imageLoadFailed ? (
              <img
                src={avatar}
                alt={user?.name || ''}
                className="h-6 w-6"
                referrerPolicy="no-referrer"
                onError={() => setImageLoadFailed(true)}
              />
            ) : (
              <CustomIcon
                name="person"
                className="w-6 h-6 text-chalkboard-70 dark:text-chalkboard-40 bg-chalkboard-20 dark:bg-chalkboard-80"
              />
            )}
          </div>
          <CustomIcon
            name="caretDown"
            className="w-4 h-4 text-chalkboard-70 dark:text-chalkboard-40 ui-open:rotate-180"
          />
        </div>
        <Tooltip position="bottom-right" hoverOnly>
          User menu
        </Tooltip>
      </Popover.Button>
      <Popover.Panel
        data-testid="user-dropdown"
        className={`studio-menu z-10 absolute top-full right-0 mt-1 ${details ? 'w-64 max-h-[85vh] overflow-y-auto' : 'w-48'}`}
      >
        {({ close }) => (
          <>
            {user && (
              <div className="flex flex-col gap-1 px-2.5 py-3">
                <p className="m-0 text-mono text-xs" data-testid="username">
                  {displayedName || ''}
                </p>
                {displayedName !== user.email && (
                  <p
                    className="m-0 overflow-ellipsis overflow-hidden text-2 text-xs"
                    data-testid="email"
                  >
                    {user.email}
                  </p>
                )}
              </div>
            )}
            <ul className="relative flex flex-col items-stretch content-stretch p-0.5">
              {userMenuItems.map((props, index) => {
                if (props === 'break') {
                  return index !== userMenuItems.length - 1 ? (
                    <li key={`break-${index}`} className="contents">
                      <hr className="my-1 b-4/50" />
                    </li>
                  ) : null
                }

                return renderItem(props, close)
              })}
            </ul>
            <hr className="mx-0.5 my-0.5 b-4/50" />
            <div className="flex flex-col p-0.5">
              {links.map(({ label, href, icon }) => (
                <ActionButton
                  key={href}
                  Element="externalLink"
                  className={accountMenuItemClassName}
                  to={href}
                  onClick={() => close()}
                >
                  <span className="flex-1">{label}</span>
                  <CustomIcon
                    name={icon}
                    aria-hidden
                    className="h-3 w-3 text-2"
                  />
                </ActionButton>
              ))}
              {details}
              <ul className="flex flex-col">
                {signOutItems.map((item) => renderItem(item, close))}
              </ul>
            </div>
          </>
        )}
      </Popover.Panel>
    </Popover>
  )
}

export default UserSidebarMenu
