import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { LayoutPanel } from '@src/components/layout/Panel'
import Tooltip from '@src/components/Tooltip'
import { FilePaneEmptyState } from '@src/components/FilePaneEmptyState'
import { Tabs } from '@kittycad/ui-components'
import type { ReadonlySignal } from '@preact/signals-core'
import type {
  EditorTabIndicator,
  EditorsService,
  EditorNaming,
} from '@src/lib/editors/registry/contract'
import { EditorView } from '@src/lib/editors/EditorView'
import { TabViewPicker } from '@src/components/TabViewPicker'
import fsZds from '@src/lib/fs-zds'
import { trap } from '@src/lib/trap'
import type { AreaTypeComponentProps } from '@src/lib/layout'
import { useEffect, useMemo, useRef, useState } from 'react'
import styles from './EditorsPane.module.css'

import { EditorPathInput } from '@src/lib/editors/EditorPathInput'

/**
 * The registry owns the views; a tab can show two view instances, while its backing document can be shared.
 * TODO: Consolidate this pane with `LayoutType.Panes` once it supports labeled tabs
 * and closing content independently from hiding the pane.
 */
export function EditorsPane({
  editors: service,
  indicators,
  naming,
  layout,
  onClose,
  onOpenEditor,
}: Pick<AreaTypeComponentProps, 'layout' | 'onClose'> & {
  naming?: EditorNaming
  editors: EditorsService
  indicators?: ReadonlySignal<readonly EditorTabIndicator[]>
  onOpenEditor?: () => void
}) {
  useSignals()
  const views = service.views.value
  const panelKeys = useRef(new WeakMap<object, number>())
  const nextKey = useRef(0)
  for (const view of views) {
    if (!panelKeys.current.has(view))
      panelKeys.current.set(view, nextKey.current++)
  }
  const tabs = useMemo(
    () => Map.groupBy(views, (view) => view.tabId ?? view.id),
    [views]
  )
  const viewToReveal = service.viewToReveal.value
  const previousTabs = useRef(tabs)
  const [activeId, setActiveId] = useState<symbol | null>(
    () => Array.from(tabs.keys()).at(-1) ?? null
  )
  useEffect(() => {
    const previous = previousTabs.current
    previousTabs.current = tabs
    const ids = Array.from(tabs.keys())
    const newest = ids.findLast((id) => !previous.has(id))
    setActiveId((current) => {
      if (newest) return newest
      if (current && tabs.has(current)) return current
      const previousIndex = Array.from(previous.keys()).findIndex(
        (id) => id === current
      )
      return ids[Math.max(0, Math.min(previousIndex, ids.length - 1))] ?? null
    })
  }, [tabs])

  useEffect(() => {
    if (!viewToReveal) return
    const target = service.views
      .peek()
      .find((view) => view.id === viewToReveal.id)
    if (target) setActiveId(target.tabId ?? target.id)
  }, [service, viewToReveal])

  const tabIndicators = [...(indicators?.value ?? [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0)
  )

  return (
    <LayoutPanel
      id={`${layout.id}-pane`}
      title={layout.label}
      className={styles.pane}
    >
      <Tabs
        label="Open editors"
        postfixAlign="end"
        postfix={
          <>
            <button
              type="button"
              aria-label="New editor"
              className={styles.iconButton}
              onClick={() => {
                const editor = service.createEditor()
                if (trap(editor)) return
                const view = service.createView(editor)
                if (trap(view)) service.closeEditor(editor.id)
              }}
            >
              <CustomIcon name="plus" className="h-3.5 w-3.5" aria-hidden />
              <Tooltip position="bottom-right">New editor</Tooltip>
            </button>
            {onOpenEditor && (
              <button
                type="button"
                aria-label="Open editor"
                onClick={onOpenEditor}
                className={styles.iconButton}
              >
                <CustomIcon
                  name="folderOpen"
                  className="h-3.5 w-3.5"
                  aria-hidden
                />
                <Tooltip position="bottom-right">Open editor</Tooltip>
              </button>
            )}
            {onClose && (
              <button
                type="button"
                aria-label="Close Editors pane"
                onClick={() => onClose()}
                className={styles.iconButton}
              >
                <CustomIcon name="close" className="h-3.5 w-3.5" aria-hidden />
                <Tooltip position="bottom-right">Close pane</Tooltip>
              </button>
            )}
          </>
        }
        emptyState={<FilePaneEmptyState icon="code" onOpen={onOpenEditor} />}
        selectedId={activeId}
        onChange={setActiveId}
        items={Array.from(tabs, ([tabId, members]) => {
          const instance = members[0]
          const editor = instance.editor
          const request = naming?.state(editor).value
          const namingViewId =
            request?.viewId ?? views.find((view) => view.editor === editor)?.id
          return {
            id: tabId,
            label: (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="truncate">
                  {editor.src.value
                    ? fsZds.basename(editor.src.value)
                    : 'Untitled'}
                </span>
                {tabIndicators.map(({ id, component: Indicator }) => (
                  <Indicator key={id} editor={editor} instance={instance} />
                ))}
              </span>
            ),
            onFocus: () => naming?.focus(editor, instance.id),
            onDoubleClick: naming
              ? () => {
                  trap(naming.rename(editor, instance.id))
                }
              : undefined,
            labelEditor:
              naming && request && namingViewId === instance.id ? (
                <EditorPathInput
                  editor={editor}
                  naming={naming}
                  onFinish={() => {
                    const codeView = instance.codeView.peek()
                    if (
                      codeView &&
                      instance.element.peek()?.contains(codeView.dom)
                    )
                      codeView.focus()
                    else instance.element.peek()?.focus()
                  }}
                />
              ) : undefined,
            title: editor.src.value ?? 'Untitled',
            accessory: (
              <TabViewPicker
                name={
                  editor.src.value
                    ? fsZds.basename(editor.src.value)
                    : 'Untitled'
                }
                view={service.viewState(instance).value.selected}
                views={service.viewState(instance).value.available}
                onFocus={() => setActiveId(tabId)}
                onChange={(viewId) => {
                  trap(service.setView(instance.id, viewId))
                }}
              />
            ),
            close: {
              label: `Close ${editor.src.value ?? 'Untitled'}`,
              tooltip: 'Close editor',
              onClose: () => {
                for (const member of members) trap(service.closeView(member.id))
              },
            },
            renderPanel: (active) => (
              <div className="flex h-full min-h-0 min-w-0 w-full divide-x">
                {members.map((member) => (
                  <div
                    key={panelKeys.current.get(member)}
                    className="min-w-0 flex-1"
                  >
                    <EditorView
                      instance={member}
                      editors={service}
                      active={active}
                    />
                  </div>
                ))}
              </div>
            ),
          }
        })}
      />
    </LayoutPanel>
  )
}
