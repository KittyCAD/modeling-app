import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { useRef, type ReactElement } from 'react'
import type { ResolvedTheme } from '@src/lib/theme'
import { Popover, Portal } from '@headlessui/react'
import { FloatingPopoverPanel } from '@kittycad/ui-components'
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
  const buttonRef = useRef<HTMLButtonElement>(null)
  return (
    <Popover className="absolute top-0 right-0 pointer-events-auto">
      {(popover) => (
        <>
          <Popover.Button
            ref={buttonRef}
            className="border-none p-0 m-0 -translate-y-1/4 translate-x-1/4"
          >
            <CustomIcon
              name="caretDown"
              className="w-4 h-4 ui-open:rotate-180"
            />
            <span className="sr-only">View settings</span>
          </Popover.Button>
          {popover.open && (
            <Portal>
              <FloatingPopoverPanel
                buttonRef={buttonRef}
                placement="top-end"
                gap={8}
                data-testid="gizmo-view-menu"
                className="pointer-events-auto z-50 w-48 max-w-[calc(100vw-1rem)] max-h-[var(--popover-available-height)] overflow-y-auto rounded border border-solid border-chalkboard-10 bg-chalkboard-10 shadow-lg dark:border-chalkboard-90 dark:bg-chalkboard-90"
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
              </FloatingPopoverPanel>
            </Portal>
          )}
        </>
      )}
    </Popover>
  )
}
