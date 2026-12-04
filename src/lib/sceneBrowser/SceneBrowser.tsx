import { Resizable } from 're-resizable'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { ReadonlySignal } from '@preact/signals-core'
import './SceneBrowser.css'

export interface SceneBrowserControls {
  collapsed: ReadonlySignal<boolean>
  toggle: () => void
  bindViewport: (viewport: HTMLElement) => () => void
}

/** Each viewport owns its tray state; mounting rows never selects another view. */
export function SceneBrowser({
  controls,
  shortcut,
  children,
}: {
  controls: SceneBrowserControls
  shortcut?: string
  children: ReactNode
}) {
  useSignals()
  const collapsed = controls.collapsed.value
  const [width, setWidth] = useState(280)
  const [bounds, setBounds] = useState<{ width: number; height: number }>()
  const aside = useRef<HTMLElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const content = useId()
  const tooltip = useId()
  const wasCollapsed = useRef(collapsed)
  const focusInside = useRef(false)
  useEffect(() => {
    if (wasCollapsed.current !== collapsed && focusInside.current)
      button.current?.focus()
    wasCollapsed.current = collapsed
  }, [collapsed])
  useEffect(() => {
    const viewport = aside.current?.closest<HTMLElement>(
      '[data-scene-browser-viewport]'
    )
    if (!viewport) return
    const measure = () => {
      if (viewport.clientWidth && viewport.clientHeight)
        setBounds({
          width: viewport.clientWidth,
          height: viewport.clientHeight,
        })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    const dispose = controls.bindViewport(viewport)
    return () => {
      observer.disconnect()
      dispose()
    }
  }, [controls])
  const label = collapsed ? 'Expand scene browser' : 'Collapse scene browser'
  return (
    <aside
      ref={aside}
      className={`scene-browser${collapsed ? ' is-collapsed' : ''}`}
      aria-label="Scene browser"
      onFocusCapture={() => {
        focusInside.current = true
      }}
      onBlurCapture={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          focusInside.current = false
      }}
      data-appearance="hud"
    >
      <button
        ref={button}
        type="button"
        className="scene-browser-title"
        aria-label={label}
        aria-expanded={!collapsed}
        aria-controls={content}
        aria-describedby={tooltip}
        onClick={controls.toggle}
      >
        <CustomIcon
          name="layout"
          aria-hidden="true"
          className="scene-browser-toggle-icon"
        />
        {!collapsed && <span>Scene browser</span>}
        <Tooltip id={tooltip} position="right">
          {label}
          {shortcut && <kbd className="hotkey ml-2">{shortcut}</kbd>}
        </Tooltip>
      </button>
      {!collapsed && (
        <Resizable
          size={{
            width: Math.min(width, bounds?.width ?? width),
            height: 'auto',
          }}
          minWidth={Math.min(200, bounds?.width ?? 200)}
          maxWidth={bounds?.width ?? '100vw'}
          enable={{ right: true }}
          onResizeStop={(_event, _direction, element) =>
            setWidth(element.offsetWidth)
          }
        >
          <div
            id={content}
            className="scene-browser-content"
            style={{
              maxHeight: bounds
                ? Math.max(
                    0,
                    bounds.height - (button.current?.offsetHeight ?? 40) - 2
                  )
                : undefined,
            }}
          >
            {children}
          </div>
        </Resizable>
      )}
    </aside>
  )
}
