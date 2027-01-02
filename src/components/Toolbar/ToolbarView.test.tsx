import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import {
  ToolbarView,
  type ToolbarViewItem,
} from '@src/components/Toolbar/ToolbarView'

function action(title: string): ToolbarViewItem {
  return {
    id: title.toLowerCase(),
    title,
    description: `Use ${title} on the selected profiles.`,
    status: 'available',
    icon: 'extrude',
    links: [
      {
        label: 'Documentation',
        url: 'https://zoo.dev/docs/kcl-std/functions/std-sketch-extrude',
      },
    ],
    onClick: vi.fn(),
  }
}

it('keeps active and disabled states, modifier clicks, and rich command help in the shared toolbar', () => {
  const extrude = { ...action('Extrude'), isActive: true }
  const loft = { ...action('Loft'), disabled: true }
  render(
    <ToolbarView items={[extrude, loft]} mode="modeling" platform="linux" />
  )
  const button = screen.getByRole('button', { name: 'Extrude' })
  expect(button).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(button, { ctrlKey: true })
  expect(extrude.onClick).toHaveBeenCalledWith(
    expect.objectContaining({ ctrlKey: true })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Loft' }))
  expect(loft.onClick).not.toHaveBeenCalled()
  fireEvent.mouseOver(button)
  expect(
    screen.getByText('Use Extrude on the selected profiles.')
  ).toBeInTheDocument()
  expect(
    screen.getAllByRole('link', { name: /Open Documentation/, hidden: true })[0]
  ).toHaveAttribute('href', extrude.links[0].url)
})

it('keeps Home shortcuts above expanded tools without duplicating commands from a menu', () => {
  const line = action('Line')
  const rectangle = action('Rectangle')
  const center = action('Center Rectangle')
  const expansion = {
    compact: [line, rectangle],
    expanded: true,
    toggle: vi.fn(),
    hide: vi.fn(),
  }
  const items = [line, { id: 'Rectangles', array: [rectangle, center] }]
  const { rerender } = render(
    <ToolbarView
      items={items}
      mode="sketchSolve"
      platform="linux"
      expansion={expansion}
    />
  )
  const button = (name: string) => screen.getByRole('button', { name })
  fireEvent.click(button('Line'))
  fireEvent.click(button('Rectangle'))
  fireEvent.click(button('Center Rectangle'))
  expect(line.onClick).toHaveBeenCalledOnce()
  expect(rectangle.onClick).toHaveBeenCalledOnce()
  expect(center.onClick).toHaveBeenCalledOnce()
  fireEvent.click(button('Less'))
  expect(expansion.toggle).toHaveBeenCalledOnce()
  rerender(
    <ToolbarView
      items={items}
      mode="sketchSolve"
      platform="linux"
      expansion={{ ...expansion, expanded: false }}
    />
  )
  expect(button('More')).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: 'Center Rectangle' })).toBeNull()
  fireEvent.click(button('Hide toolbar'))
  expect(expansion.hide).toHaveBeenCalledOnce()
})

it('keeps enabled recent constraints in the tab order', () => {
  const constraints = [
    action('Coincident'),
    { ...action('Parallel'), disabled: true },
    action('Fixed'),
  ]
  render(
    <ToolbarView
      items={[{ id: 'constraints', display: 'recent', array: constraints }]}
      mode="sketchSolve"
      platform="linux"
    />
  )
  const trigger = screen.getByRole('button', { name: /constraints: open menu/ })
  fireEvent.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')

  const first = screen.getByTestId('dropdown-coincident')
  const last = screen.getByTestId('dropdown-fixed')
  expect(first).toBeEnabled()
  expect(first.tabIndex).toBe(0)
  expect(screen.getByTestId('dropdown-parallel')).toBeDisabled()
  expect(last).toBeEnabled()
  expect(last.tabIndex).toBe(0)
})

it('retains split-button choices so the selected command can be invoked again', () => {
  const extrude = action('Extrude'),
    loft = action('Loft')
  render(
    <ToolbarView
      items={[{ id: 'Solids', array: [extrude, loft] }]}
      mode="modeling"
      platform="linux"
    />
  )
  fireEvent.click(screen.getByRole('button', { name: /Solids: open menu/ }))
  fireEvent.click(screen.getByRole('button', { name: /Loft/ }))
  expect(loft.onClick).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Loft' }))
  expect(loft.onClick).toHaveBeenCalledTimes(2)
  expect(extrude.onClick).not.toHaveBeenCalled()
})

it('keeps the last-used dropdown action independent in two toolbars', () => {
  const firstExtrude = action('Extrude'),
    firstLoft = action('Loft')
  const secondExtrude = action('Extrude'),
    secondLoft = action('Loft')
  render(
    <>
      <ToolbarView
        idPrefix="first-"
        items={[{ id: 'Solids', array: [firstExtrude, firstLoft] }]}
        mode="modeling"
        platform="linux"
      />
      <ToolbarView
        idPrefix="second-"
        items={[{ id: 'Solids', array: [secondExtrude, secondLoft] }]}
        mode="modeling"
        platform="linux"
      />
    </>
  )
  const [first, second] = screen.getAllByRole('toolbar')
  fireEvent.click(
    within(first).getByRole('button', { name: /Solids: open menu/ })
  )
  fireEvent.click(screen.getByRole('button', { name: /Loft/ }))
  fireEvent.click(within(second).getByRole('button', { name: 'Extrude' }))
  expect(firstLoft.onClick).toHaveBeenCalledOnce()
  expect(secondExtrude.onClick).toHaveBeenCalledOnce()
  expect(secondLoft.onClick).not.toHaveBeenCalled()
})

afterEach(() => vi.unstubAllGlobals())

it.each(['Union', 'Subtract', 'Intersect'])(
  'opens %s documentation independently of its modeling command',
  async (title) => {
    const user = userEvent.setup()
    const openExternal = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('electron', { openExternal })
    const tools = ['Union', 'Subtract', 'Intersect'].map((name) => ({
      ...action(name),
      links: [
        {
          label: 'KCL docs',
          url: `https://zoo.dev/docs/kcl-std/functions/std-solid-${name.toLowerCase()}`,
        },
      ],
    }))
    render(
      <ToolbarView
        items={[{ id: 'booleans', array: tools }]}
        mode="modeling"
        platform="linux"
      />
    )
    const trigger = screen.getByRole('button', { name: /booleans: open menu/ })
    await user.click(trigger)
    const item = tools.find((tool) => tool.title === title)!
    const link = screen.getByRole('link', { name: `${title} docs` })
    const command = screen.getByTestId(`dropdown-${item.id}`)
    expect(link).toHaveAttribute('href', item.links[0].url)
    expect(link).toHaveAttribute('target', '_blank')
    command.focus()
    await user.tab()
    expect(link).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(openExternal).toHaveBeenCalledWith(item.links[0].url)
    await user.click(link)
    expect(openExternal).toHaveBeenCalledTimes(2)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    for (const tool of tools) {
      expect(tool.onClick).not.toHaveBeenCalled()
    }
    await user.tab({ shift: true })
    expect(command).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(item.onClick).toHaveBeenCalledOnce()
    expect(
      screen.getByRole('button', { name: /booleans: open menu/ })
    ).toHaveAttribute('aria-expanded', 'false')
  }
)

it.each(['gdt', 'gears', 'pattern', 'planes', 'surface', 'transform'])(
  'preserves the existing command controls for the %s menu',
  (group) => {
    const profile = action('Profile')
    profile.links.push({
      label: 'KCL docs (faces)',
      url: 'https://zoo.dev/docs',
    })
    const tools = [profile, action('Union')]
    render(
      <ToolbarView
        items={[{ id: group, array: tools }]}
        mode="modeling"
        platform="linux"
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(group + ': open menu') })
    )
    for (const tool of tools) {
      const command = screen.getByTestId('dropdown-' + tool.id)
      expect(command.tabIndex).toBe(-1)
      expect(within(command.closest('li')!).queryByRole('link')).toBeNull()
    }
    fireEvent.click(screen.getByTestId('dropdown-profile'))
    expect(profile.onClick).toHaveBeenCalledOnce()
  }
)
