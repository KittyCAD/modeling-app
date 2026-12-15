import { LayoutRootNode } from '@src/lib/layout/components'
import { LayoutType, type Layout } from '@src/lib/layout/types'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it('uses the registered pane toolbar and falls back when the plugin retires', () => {
  const layout: Layout = {
    id: 'drawer',
    label: 'Drawer',
    type: LayoutType.Panes,
    side: 'inline-end',
    activeIndices: [],
    sizes: [],
    splitOrientation: 'block',
    children: [],
    controlBar: { type: 'contributed', id: 'plugin.drawer' },
  }
  const props = {
    layout,
    getLayout: () => layout,
    setLayout: vi.fn(),
    showDebugPanel: false,
    notifications: [],
    artifactGraph: new Map(),
  }
  const toolbars = new Map([
    ['plugin.drawer', () => <nav aria-label="Project drawer" />],
  ])
  const { rerender } = render(
    <LayoutRootNode {...props} paneToolbars={toolbars} />
  )
  expect(
    screen.getByRole('navigation', { name: 'Project drawer' })
  ).toBeVisible()
  rerender(<LayoutRootNode {...props} />)
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('list')).toBeInTheDocument()
})
