import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { ResolvedTheme } from '@src/lib/theme'
import { autoUpdate } from '@floating-ui/dom'
import { Popover } from '@headlessui/react'
import { CustomIcon } from '@src/components/CustomIcon'
import { AxisGizmoView } from '@src/components/gizmo/AxisGizmoView'
import { CubeGizmoView } from '@src/components/gizmo/CubeGizmoView'

export function GizmoView({
  sceneInfra,
  gizmoType,
  theme,
  menuItems,
  disabled = false,
}: {
  sceneInfra: Pick<SceneInfra, 'camControls'>
  gizmoType: 'axis' | 'cube'
  theme: ResolvedTheme
  menuItems: ReactElement[]
  disabled?: boolean
}) {
  return (
    <div className="relative">
      {gizmoType === 'axis' ? (
        <AxisGizmoView
          sceneInfra={sceneInfra}
          disabled={disabled}
          menuItems={menuItems}
        />
      ) : (
        <CubeGizmoView
          sceneInfra={sceneInfra}
          resolvedTheme={theme}
          disableOrbit={disabled}
        />
      )}
      <GizmoDropdown items={menuItems} />
    </div>
  )
}

function GizmoDropdown({ items }: { items: React.ReactElement[] }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const button = trigger.current
    if (!button || !panel) return
    // Keep keyboard focus in this Modeling view while escaping its clipping.
    panel.showPopover()
    return autoUpdate(button, panel, () => {
      const { top, bottom, right } = button.getBoundingClientRect()
      const gap = 8
      const above = top - 2 * gap
      const below = innerHeight - bottom - 2 * gap
      const height =
        panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const openUp = above >= height || above >= below
      panel.style.maxHeight = Math.max(0, openUp ? above : below) + 'px'
      panel.style.left =
        Math.max(gap, Math.min(right, innerWidth - gap) - panel.offsetWidth) +
        'px'
      panel.style.top =
        (openUp ? top - gap - panel.offsetHeight : bottom + gap) + 'px'
    })
  }, [panel])

  return (
    <Popover className="absolute top-0 right-0 pointer-events-auto">
      {(popover) => (
        <>
          <Popover.Button
            ref={trigger}
            className="border-none p-0 m-0 -translate-y-1/4 translate-x-1/4"
          >
            <CustomIcon
              name="caretDown"
              className="w-4 h-4 ui-open:rotate-180"
            />
            <span className="sr-only">View settings</span>
          </Popover.Button>
          <Popover.Panel
            ref={setPanel}
            popover="manual"
            data-testid="gizmo-view-menu"
            className={`fixed inset-auto m-0 p-0 w-48 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain pointer-events-auto text-inherit bg-chalkboard-10 dark:bg-chalkboard-90
      border border-solid border-chalkboard-10 dark:border-chalkboard-90 rounded
      shadow-lg`}
          >
            <ul className="relative flex flex-col items-stretch content-stretch p-0.5">
              {items.map((item, index) => (
                <li
                  key={index}
                  className="contents"
                  onClick={() => popover.close()}
                >
                  {item}
                </li>
              ))}
            </ul>
          </Popover.Panel>
        </>
      )}
    </Popover>
  )
}
