import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import {
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  type SyntheticEvent,
} from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { ActionButton } from '@src/components/ActionButton'
import { AreaToggleIcon } from '@src/lib/workspaces/AreaToggleIcon'
import styles from './ModelTree.module.css'
import Tooltip from '@src/components/Tooltip'
import usePlatform from '@src/hooks/usePlatform'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { keymapKeystrokesDisplay } from '@src/registry/contracts/keymap'
import type { modelTree, TreeTarget } from '@src/lib/modelTree/registry'

export function createModelTreeState() {
  return {
    expanded: signal(true),
    collapsed: signal(new Map<string, boolean>()),
  }
}
export interface ModelTreeProps {
  tree: ReturnType<typeof modelTree.create>['exports']
  state: ReturnType<typeof createModelTreeState>
  instance: EditorAreaGroup
}
const stopHudEvent = (event: SyntheticEvent) => event.stopPropagation()

export function ModelTree(props: ModelTreeProps) {
  useSignals()
  const { tree, state } = props
  const root = useRef<HTMLDivElement>(null)
  const target = useRef<TreeTarget | null>(null)
  const available = tree.areas.value.length > 0
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const view: TreeTarget = {
      root: element,
      focus: () => {
        state.expanded.value = true
        element.focus({ preventScroll: true })
      },
      collapse: () => {
        state.expanded.value = false
        element.blur()
        tree.focused.value = undefined
      },
      toggleArea: (id) => {
        const area = tree.areas.peek().find((a) => a.id === id)
        if (!area) return
        const before = state.collapsed.peek()
        state.collapsed.value = new Map(before).set(
          id,
          !(before.get(id) ?? area.defaultCollapsed ?? false)
        )
      },
    }
    target.current = view
    return tree.attach(view)
  }, [tree, state, available])
  if (!available) return null
  return (
    <div
      ref={root}
      tabIndex={-1}
      aria-label="Model tree controls"
      role="group"
      className={`${styles.host} group/tree absolute left-0 top-14 bottom-3 z-[18] flex max-w-full items-start pointer-events-none outline-none`}
      onFocusCapture={() => {
        if (state.expanded.peek() && target.current)
          tree.focused.value = target.current
      }}
      onBlurCapture={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget) &&
          tree.focused.peek() === target.current
        )
          tree.focused.value = undefined
      }}
    >
      <TreeContent
        {...props}
        expand={() => target.current?.focus()}
        collapse={() => target.current?.collapse()}
        toggleArea={(id) => target.current?.toggleArea(id)}
      />
    </div>
  )
}

function TreeContent({
  tree,
  state,
  instance,
  expand,
  collapse,
  toggleArea,
}: ModelTreeProps & {
  expand: () => void
  collapse: () => void
  toggleArea: (id: string) => void
}) {
  useSignals()
  const prefix = useId()
  const platform = usePlatform()
  const registeredAreas = tree.areas.value
  const isExpanded = state.expanded.value
  const hints = tree.hints.value
  const modelTreeToggleKeybinding = keymapKeystrokesDisplay(
    hints.toggle,
    platform
  )
  const areaKeybindingsById = new Map(
    registeredAreas.map((a) => [
      a.id,
      keymapKeystrokesDisplay(hints.areas.get(a.id), platform),
    ])
  )
  if (registeredAreas.length === 0) {
    return null
  }

  if (!isExpanded) {
    return (
      <div
        className={`${styles.rail} relative pointer-events-auto w-9 bg-default`}
        data-onboarding-id="engine-scene-model-tree-hud"
        data-testid="engine-scene-model-tree-hud-collapsed"
      >
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          type="button"
          aria-label="Expand model tree"
          data-testid="engine-scene-model-tree-hud-expand"
          className="!w-full flex-col !gap-2 !py-2 !rounded-l-none"
          onClick={(event) => {
            event.stopPropagation()
            expand()
          }}
          onContextMenu={stopHudEvent}
          onDoubleClick={stopHudEvent}
        >
          <span
            data-testid="engine-scene-model-tree-hud-collapsed-label"
            className="text-[13px] font-medium tracking-normal"
            style={{ writingMode: 'vertical-rl' }}
          >
            Model tree
          </span>
          <AreaToggleIcon collapsed />
          <Tooltip
            position="right"
            contentClassName="min-w-44"
            wrapperClassName="ui-open:hidden"
          >
            <div className="flex flex-col gap-2 text-left text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="text-2">Toggle open</span>
                {modelTreeToggleKeybinding && (
                  <kbd
                    className="hotkey text-xs"
                    data-testid="engine-scene-model-tree-hud-toggle-keybinding-tooltip"
                  >
                    {modelTreeToggleKeybinding}
                  </kbd>
                )}
              </div>
              <div>
                <div className="mb-1 font-medium">Contains</div>
                <div className="block w-full my-2 h-[1px] bg-4" />
                <ol className="m-0 text-default flex list-none flex-col gap-1 p-0">
                  {registeredAreas.map((area) => {
                    const areaKeybinding = areaKeybindingsById.get(area.id)

                    return (
                      <li
                        key={area.id}
                        data-engine-scene-hud-tooltip-area-id={area.id}
                        className="flex items-center justify-between gap-4"
                      >
                        <span>{area.title}</span>
                        {areaKeybinding && (
                          <kbd
                            className="hotkey text-xs"
                            data-testid={`engine-scene-model-tree-hud-tooltip-area-${area.id}-keybinding`}
                          >
                            {areaKeybinding}
                          </kbd>
                        )}
                      </li>
                    )
                  })}
                </ol>
              </div>
            </div>
          </Tooltip>
        </ActionButton>
      </div>
    )
  }

  return (
    <section
      tabIndex={-1}
      aria-label="Model tree"
      className={`${styles.panel} pointer-events-auto relative flex max-h-full w-72 max-w-full flex-col overflow-hidden bg-default text-default`}
      data-onboarding-id="engine-scene-model-tree-hud"
      data-testid="engine-scene-model-tree-hud"
      onClick={stopHudEvent}
      onContextMenu={stopHudEvent}
      onDoubleClick={stopHudEvent}
    >
      <header className="flex h-9 shrink-0 items-center justify-between gap-1 pl-3 pr-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-medium">Model tree</span>
          {modelTreeToggleKeybinding && (
            <kbd
              className={`hotkey shrink-0 ${styles.hint}`}
              data-testid="engine-scene-model-tree-hud-toggle-keybinding"
            >
              {modelTreeToggleKeybinding}
            </kbd>
          )}
        </div>
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          type="button"
          aria-label="Collapse model tree"
          iconOnly
          title="Collapse model tree"
          data-testid="engine-scene-model-tree-hud-collapse"
          data-collapse=""
          onClick={() => collapse()}
        >
          <AreaToggleIcon collapsed={false} />
        </ActionButton>
      </header>
      <div className={`${styles.scroll} min-h-0 overflow-auto pb-1`}>
        {registeredAreas.map((area) => {
          const Component = area.Component
          const HeaderActions = area.HeaderActions
          const isAreaCollapsed =
            state.collapsed.value.get(area.id) ?? area.defaultCollapsed ?? false
          const panelId = `${prefix}-${area.id}`
          const areaKeybinding = areaKeybindingsById.get(area.id)

          return (
            <section
              key={area.id}
              data-engine-scene-hud-area-id={area.id}
              data-testid={`engine-scene-hud-area-${area.id}`}
              className="px-1"
            >
              <div className="flex items-center gap-1 py-1">
                <ActionButton
                  Element="button"
                  variant="ghost"
                  size="sm"
                  type="button"
                  data-testid={`engine-scene-hud-area-${area.id}-toggle`}
                  className="min-w-0 flex-1 !justify-start !gap-1.5 !px-1 text-left"
                  aria-expanded={!isAreaCollapsed}
                  aria-controls={panelId}
                  onClick={() => toggleArea(area.id)}
                >
                  <CustomIcon
                    name="caretDown"
                    className={`h-4 w-4 shrink-0 ${isAreaCollapsed ? '-rotate-90' : 'rotate-0'}`}
                    aria-hidden
                  />
                  {area.icon && (
                    <CustomIcon
                      name={area.icon}
                      className="h-4 w-4 shrink-0"
                      aria-hidden
                    />
                  )}
                  <span className="truncate text-[13px] font-medium">
                    {area.title}
                  </span>
                  {areaKeybinding && (
                    <kbd
                      className={`hotkey shrink-0 ${styles.hint}`}
                      data-testid={`engine-scene-hud-area-${area.id}-keybinding`}
                    >
                      {areaKeybinding}
                    </kbd>
                  )}
                </ActionButton>
                {HeaderActions && (
                  <div className="shrink-0">
                    <Suspense fallback={null}>
                      <HeaderActions />
                    </Suspense>
                  </div>
                )}
              </div>
              <div
                id={panelId}
                hidden={isAreaCollapsed}
                className="min-w-0 pl-3"
              >
                {!isAreaCollapsed && (
                  <Suspense fallback={null}>
                    <Component instance={instance} />
                  </Suspense>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </section>
  )
}
