import {
  ToolbarView,
  type ToolbarViewItem,
} from '@src/components/Toolbar/ToolbarView'
import { useMenuListener } from '@src/hooks/useMenu'
import usePlatform from '@src/hooks/usePlatform'
import type { BlankSceneTool } from '@src/lib/kcl/modeling/behavior'
import { buildToolbarConfig, type ToolbarItem } from '@src/lib/toolbar'

/** Resolve only the idle tools. No selection, model, or machine exists yet. */
export default function BlankToolbar({
  start,
  readOnly,
}: {
  start: (tool: BlankSceneTool) => void
  readOnly: boolean
}) {
  const platform = usePlatform()
  useMenuListener(({ menuLabel }) => {
    if (!readOnly && menuLabel === 'Design.Start sketch') start('sketch')
  })
  const { modeling } = buildToolbarConfig({
    send: (event) => {
      if (event.type === 'Find and select command') start(event.data)
    },
  })
  function resolve(item: ToolbarItem): ToolbarViewItem {
    const sketch = item.id === 'sketch'
    const select = sketch ? () => start('sketch') : item.onBlankClick
    return {
      id: item.id,
      title: sketch
        ? 'Start Sketch'
        : typeof item.title === 'string'
          ? item.title
          : item.id,
      icon: item.icon,
      status: item.status,
      description: item.description ?? '',
      links: item.links,
      showTitle: item.showTitle,
      disabled: readOnly || !select,
      onClick: () => select?.(),
    }
  }
  return (
    <div className="toolbar-container pointer-events-none absolute inset-x-0 top-0 z-[19]">
      <ToolbarView
        mode="modeling"
        platform={platform}
        items={modeling.items.map((item) =>
          item === 'break'
            ? item
            : 'array' in item
              ? { ...item, array: item.array.map(resolve) }
              : resolve(item)
        )}
      />
    </div>
  )
}
