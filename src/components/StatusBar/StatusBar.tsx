import { useSignals } from '@preact/signals-react/runtime'
import {
  WorkspaceStatus,
  type StatusContext,
} from '@src/lib/workspaces/WorkspaceStatus'
import { Popover } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import { ActionIcon } from '@src/components/ActionIcon'
import type { StatusBarItemType } from '@src/components/StatusBar/statusBarTypes'
import Tooltip, { type TooltipProps } from '@src/components/Tooltip'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: status-bar links receive router location (useLocation).
import { useLocation } from 'react-router-dom'
import { Fragment } from 'react/jsx-runtime'
import type { ReactNode } from 'react'
import styles from './StatusBar.module.css'

export function StatusBar({
  visible,
  workspace,
  globalItems,
  localItems,
  activeFileRoutePath,
}: {
  visible: boolean
  workspace?: StatusContext
  globalItems: StatusBarItemType[]
  localItems: StatusBarItemType[]
  activeFileRoutePath?: string
}) {
  useSignals()
  const current = workspace?.library.active.value
  return (
    <StatusBarFrame
      id="statusbar"
      autoHide={!visible && !current?.arranging.value}
      className="box-content h-8 bg-chalkboard-20 dark:bg-chalkboard-90 text-chalkboard-80 dark:text-chalkboard-30 border-t-chalkboard-30 dark:border-t-chalkboard-80"
    >
      {current && workspace ? (
        <WorkspaceStatus
          key={current.definition.id}
          current={current}
          context={workspace}
          start={globalItems}
          end={localItems}
          render={(item, side) => (
            <StatusBarItem
              {...item}
              position={side === 'start' ? 'left' : 'right'}
              activeFileRoutePath={activeFileRoutePath}
            />
          )}
        />
      ) : (
        <>
          <menu id="statusbar-globals" className="flex items-stretch">
            {globalItems.map((item, index, arr) => (
              <Fragment key={item.id}>
                <StatusBarItem
                  {...item}
                  position="left"
                  activeFileRoutePath={activeFileRoutePath}
                />
                {index < arr.length - 1 && (
                  <div className="w-[1px] self-stretch bg-chalkboard-30 dark:bg-chalkboard-80" />
                )}
              </Fragment>
            ))}
          </menu>
          <menu id="statusbar-locals" className="flex items-stretch">
            {localItems.map((item, index, arr) => (
              <Fragment key={item.id}>
                <StatusBarItem
                  {...item}
                  position="right"
                  activeFileRoutePath={activeFileRoutePath}
                />
                {index < arr.length - 1 && (
                  <div className="w-[1px] self-stretch bg-chalkboard-30 dark:bg-chalkboard-80" />
                )}
              </Fragment>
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
  autoHide = false,
  className = 'b-3 bg-2 text-2',
}: {
  children: ReactNode
  id?: string
  label?: string
  autoHide?: boolean
  className?: string
}) {
  return (
    <footer
      id={id}
      aria-label={label}
      className={`${autoHide ? styles.autoHide : 'relative'} z-40 flex min-h-8 shrink-0 items-stretch justify-between border-t ${className}`}
    >
      {children}
    </footer>
  )
}

export const defaultStatusBarItemClassNames =
  'flex items-center gap-2 my-0 px-2 py-1 text-xs text-chalkboard-80 dark:text-chalkboard-30 rounded-none border-none hover:bg-chalkboard-30 dark:hover:bg-chalkboard-80 focus:bg-chalkboard-30 dark:focus:bg-chalkboard-80 hover:text-chalkboard-100 dark:hover:text-chalkboard-10 focus:text-chalkboard-100 dark:focus:text-chalkboard-10  focus:outline-none focus-visible:ring-2 focus:ring-primary focus:ring-opacity-50'

function StatusBarItem(
  props: StatusBarItemType & {
    position: 'left' | 'middle' | 'right'
    activeFileRoutePath?: string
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
          className={`${defaultStatusBarItemClassNames} ${props.className}`}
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
      return <StatusBarPopoverItem {...props} position={props.position} />
    case 'text':
      return <StatusBarTextItem {...props} tooltipPosition={tooltipPosition} />
    case 'link':
    case 'externalLink':
    default:
      return (
        <ActionButton
          Element={props.element}
          to={
            props.href instanceof Function
              ? props.href(location, {
                  activeFileRoutePath: props.activeFileRoutePath,
                })
              : props.href
          }
          iconStart={
            'icon' in props
              ? props.icon && {
                  icon: props.icon,
                  bgClassName: 'bg-transparent dark:bg-transparent',
                }
              : undefined
          }
          className={`${defaultStatusBarItemClassNames} ${props.className}`}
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
      className={`${defaultStatusBarItemClassNames} ${className}`}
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

/** Shared popover chrome also works in editor views that do not own a route. */
export function StatusBarPopoverItem(
  props: Extract<StatusBarItemType, { element: 'popover' }> & {
    position: 'left' | 'middle' | 'right'
  }
) {
  const tooltipPosition: TooltipProps['position'] =
    props.position === 'middle' ? 'top' : `top-${props.position}`
  return (
    <Popover className="relative flex">
      <Popover.Button
        as={ActionButton}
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
        className={`${defaultStatusBarItemClassNames} ${props.className}`}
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
}
