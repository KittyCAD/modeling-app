import {
  WorkspaceStatus,
  type StatusContext,
} from '@src/lib/workspaces/WorkspaceStatus'
import { Popover } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import { ActionIcon } from '@src/components/ActionIcon'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import Tooltip, { type TooltipProps } from '@src/components/Tooltip'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: status-bar links receive router location (useLocation).
import { useLocation } from 'react-router-dom'
import { statusBarTextClasses } from '@src/lib/statusBar/statusBarStyles'
export { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import type { ReactNode } from 'react'

export function StatusBar({
  workspace,
  globalItems,
  localItems,
}: {
  workspace?: StatusContext
  globalItems: StatusBarItemType[]
  localItems: StatusBarItemType[]
}) {
  return (
    <StatusBarFrame id="statusbar">
      {workspace ? (
        <WorkspaceStatus
          key={JSON.stringify([
            workspace.tabId,
            workspace.arrangement.definition.id,
          ])}
          context={workspace}
          start={globalItems}
          end={localItems}
          render={(item, side) => (
            <StatusBarItem
              {...item}
              position={side === 'start' ? 'left' : 'right'}
            />
          )}
        />
      ) : (
        <>
          <menu id="statusbar-globals" className="flex items-center gap-1">
            {globalItems.map((item) => (
              <StatusBarItem key={item.id} {...item} position="left" />
            ))}
          </menu>
          <menu id="statusbar-locals" className="flex items-center gap-1">
            {localItems.map((item) => (
              <StatusBarItem key={item.id} {...item} position="right" />
            ))}
          </menu>
        </>
      )}
    </StatusBarFrame>
  )
}

/** Shared status-bar chrome; each owner supplies its own identity and scoped items. */
export function StatusBarFrame({
  children,
  id,
  label,
  className = '',
}: {
  children: ReactNode
  id?: string
  label?: string
  className?: string
}) {
  return (
    <footer
      id={id}
      aria-label={label}
      className={`relative z-40 flex min-h-9 shrink-0 items-center justify-between bg-2 p-1 text-2 ${className}`}
    >
      {children}
    </footer>
  )
}

function StatusBarItem(
  props: StatusBarItemType & {
    position: 'left' | 'middle' | 'right'
  }
) {
  const location = useLocation()
  const tooltipPosition: TooltipProps['position'] =
    props.position === 'middle' ? 'top' : `top-${props.position}`

  // If the consumer used `component`, just render that
  if ('component' in props) {
    return props.component({})
  }

  switch (props.element) {
    case 'button':
      return (
        <ActionButton
          Element="button"
          iconStart={
            'icon' in props
              ? props.icon && {
                  icon: props.icon,
                  iconClassName: props.icon === 'loading' ? 'animate-spin' : '',
                  bgClassName: 'bg-transparent dark:bg-transparent',
                }
              : undefined
          }
          variant="ghost"
          size="sm"
          iconOnly={Boolean(props.icon && (props.hideLabel || !props.label))}
          className={props.className}
          data-testid={props['data-testid']}
        >
          {'label' in props && props.label && !props.hideLabel && (
            <span>{props.label}</span>
          )}
          {(props.toolTip || (props.label && props.hideLabel)) && (
            <Tooltip
              {...(props.toolTip || { children: props.label })}
              position={tooltipPosition}
            />
          )}
        </ActionButton>
      )
    case 'popover':
      return (
        <Popover className="relative flex">
          <Popover.Button
            as={ActionButton}
            Element="button"
            iconStart={
              'icon' in props
                ? props.icon && {
                    icon: props.icon,
                    iconClassName:
                      props.icon === 'loading' ? 'animate-spin' : '',
                    bgClassName: 'bg-transparent dark:bg-transparent',
                  }
                : undefined
            }
            variant="ghost"
            size="sm"
            iconOnly={Boolean(props.icon && (props.hideLabel || !props.label))}
            className={props.className}
            data-testid={props['data-testid']}
          >
            {'label' in props && props.label && !props.hideLabel && (
              <span>{props.label}</span>
            )}
            {(props.toolTip || (props.label && props.hideLabel)) && (
              <Tooltip
                {...(props.toolTip || { children: props.label })}
                wrapperClassName={`${
                  props.toolTip?.wrapperClassName || ''
                } ui-open:hidden`}
                position={tooltipPosition}
              />
            )}
          </Popover.Button>
          <Popover.Panel>{props.popoverContent}</Popover.Panel>
        </Popover>
      )
    case 'text':
      return <StatusBarTextItem {...props} tooltipPosition={tooltipPosition} />
    case 'link':
    case 'externalLink':
    default:
      return (
        <ActionButton
          Element={props.element}
          to={
            props.href instanceof Function ? props.href(location) : props.href
          }
          iconStart={
            'icon' in props
              ? props.icon && {
                  icon: props.icon,
                  bgClassName: 'bg-transparent dark:bg-transparent',
                }
              : undefined
          }
          variant="ghost"
          size="sm"
          iconOnly={Boolean(props.icon && (props.hideLabel || !props.label))}
          className={props.className}
          data-testid={props['data-testid']}
        >
          {'label' in props && props.label && !props.hideLabel && (
            <span>{props.label}</span>
          )}
          {(props.toolTip || (props.label && props.hideLabel)) && (
            <Tooltip
              {...(props.toolTip || { children: props.label })}
              position={tooltipPosition}
            />
          )}
        </ActionButton>
      )
  }
}

export function StatusBarTextItem({
  icon,
  label,
  hideLabel,
  toolTip,
  className,
  tooltipPosition,
  'data-testid': testId,
}: Extract<StatusBarItemType, { element: 'text' }> & {
  tooltipPosition: TooltipProps['position']
}) {
  return (
    <div
      role="tooltip"
      className={`${statusBarTextClasses} ${className ?? ''}`}
      data-testid={testId}
    >
      {icon && (
        <ActionIcon
          icon={icon}
          iconClassName={icon === 'loading' ? 'animate-spin' : ''}
          bgClassName="bg-transparent dark:bg-transparent"
        />
      )}
      {label && !hideLabel && <span>{label}</span>}
      {(toolTip || (label && hideLabel)) && (
        <Tooltip
          {...(toolTip || { children: label })}
          position={tooltipPosition}
        />
      )}
    </div>
  )
}
