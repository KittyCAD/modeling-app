import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { ReactElement } from 'react'
import type { ResolvedTheme } from '@src/lib/theme'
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
  return (
    <Popover className="absolute top-0 right-0 pointer-events-auto [anchor-scope:--gizmo-view]">
      {(popover) => (
        <>
          <Popover.Button className="[anchor-name:--gizmo-view] border-none p-0 m-0 -translate-y-1/4 translate-x-1/4">
            <CustomIcon
              name="caretDown"
              className="w-4 h-4 ui-open:rotate-180"
            />
            <span className="sr-only">View settings</span>
          </Popover.Button>
          <Popover.Panel
            popover="manual"
            ref={(panel) => panel?.showPopover()}
            data-testid="gizmo-view-menu"
            className={`fixed inset-0 m-auto supports-[position-area:top]:inset-auto supports-[position-area:top]:m-2
      [position-anchor:--gizmo-view] [position-area:top_span-left] [position-try-fallbacks:flip-block] [position-try-order:most-height] justify-self-end
      w-48 max-w-[calc(100%-1rem)] min-h-[min(12rem,35vh)] max-h-[calc(100%-1rem)]
      p-0 overflow-y-auto overscroll-contain scroll-py-6 pointer-events-auto text-inherit bg-chalkboard-10 dark:bg-chalkboard-90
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
