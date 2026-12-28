import {
  WorkspaceStatus,
  type StatusContext,
} from '@src/lib/workspaces/WorkspaceStatus'
import { Popover } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionIcon } from '@src/components/ActionIcon'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import { gutter } from '@src/lib/workspaces/geometry'
import styles from './StatusBar.module.css'
import Tooltip, {
  TooltipBelowContext,
  type TooltipProps,
} from '@src/components/Tooltip'
import { statusBarTextClasses } from '@src/lib/statusBar/statusBarStyles'
export { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import type { ReactNode } from 'react'

export function StatusBar({
  position = 'bottom',
  actions,
  trailing,
  workspace,
  globalItems,
  localItems,
}: {
  position?: 'top' | 'bottom'
  actions?: Record<'start' | 'end', ReactNode>
  trailing?: ReactNode
  workspace?: StatusContext
  globalItems: StatusBarItemType[]
  localItems: StatusBarItemType[]
}) {
  return (
    <StatusBarFrame id="statusbar" top={position === 'top'}>
      {workspace ? (
        <WorkspaceStatus
          key={JSON.stringify([
            workspace.tabId,
            workspace.arrangement.definition.id,
          ])}
          context={workspace}
          top={position === 'top'}
          actions={actions}
          start={globalItems}
          end={localItems}
          render={(item, side) => (
            <StatusBarItem
              {...item}
              workspace={workspace}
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
            {actions?.start}
          </menu>
          <menu id="statusbar-locals" className="flex items-center gap-1">
            {localItems.map((item) => (
              <StatusBarItem key={item.id} {...item} position="right" />
            ))}
            {actions?.end}
          </menu>
        </>
      )}
      {trailing}
    </StatusBarFrame>
  )
}

/** Shared status-bar chrome; each owner supplies its own identity and scoped items. */
export function StatusBarFrame({
  top = false,
  children,
  id,
  label,
  className = '',
}: {
  top?: boolean
  children: ReactNode
  id?: string
  label?: string
  className?: string
}) {
  // The canvas adds a gutter below this row in the same background color.
  if (top)
    return (
      <section
        id={id}
        aria-label="Workspace status"
        className={`${styles.top} relative z-30 flex flex-wrap min-h-9 shrink-0 items-center justify-between px-1 text-2`}
        style={{ paddingTop: 4 + gutter / 2, paddingBottom: 4 - gutter / 2 }}
      >
        <TooltipBelowContext.Provider value={true}>
          {children}
        </TooltipBelowContext.Provider>
      </section>
    )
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
    workspace?: StatusContext
    position: 'left' | 'middle' | 'right'
  }
) {
  const tooltipPosition: TooltipProps['position'] =
    props.position === 'middle' ? 'top' : `top-${props.position}`

  // If the consumer used `component`, just render that
  if ('component' in props) {
    return props.component({ workspace: props.workspace })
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
                  // zds-performance-exception: activity-indicator -- Keep an explicitly loading status icon active while its owner performs asynchronous work.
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
                      // zds-performance-exception: activity-indicator -- Animate only the loading status marker, not popover opening or any completed result.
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
          to={props.href}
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
          // zds-performance-exception: activity-indicator -- Rotate only the loading icon while the status owner is busy.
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

export function ScopeLabel({
  project,
  resource,
}: {
  project?: string
  resource?: string
}) {
  const label = project ?? resource ?? 'Global'
  return (
    <span className="inline-flex h-7 items-center gap-2 px-2 text-[13px] font-semibold text-default">
      <CustomIcon
        name={project ? 'folder' : 'globe'}
        aria-hidden
        className="h-4 w-4 shrink-0 text-primary"
      />
      <span className="max-w-[min(40vw,22rem)] truncate" title={label}>
        {label}
      </span>
    </span>
  )
}
