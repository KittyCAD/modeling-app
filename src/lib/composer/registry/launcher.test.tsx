import { Registry } from 'plankton'
import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { commandLauncherService } from '@src/lib/commands/launcher'
import { Composer } from '@src/lib/composer/Composer'
import {
  composerLauncher,
  composerLauncherService,
} from '@src/lib/composer/registry/launcher'

it('focuses a single visible draft and leaves ambiguous or repeated shortcuts to the palette', async () => {
  await using registry = new Registry()
  await registry.configure([composerLauncher])
  const registerFocus = registry.required(composerLauncherService).attach
  const launcher = registry.required(commandLauncherService)
  const mount = (label: string) => {
    const ui = render(
      <Composer
        label={label}
        initialText="unfinished"
        surface="inline"
        behaviors={[]}
        registerFocus={registerFocus}
      />
    )
    const input = screen.getByLabelText(label)
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 200, 32)
    )
    return { input, ...ui }
  }
  const first = mount('Welcome')
  const second = mount('Chat')
  expect(launcher.open()).toBe(false)
  expect(first.input).not.toHaveFocus()
  expect(second.input).not.toHaveFocus()
  second.container.hidden = true
  act(() => {
    expect(launcher.open()).toBe(true)
  })
  expect(first.input).toHaveFocus()
  expect(first.input).toHaveTextContent('unfinished')
  expect(launcher.open()).toBe(false)
  first.unmount()
  expect(launcher.open()).toBe(false)
  second.container.hidden = false
  act(() => {
    expect(launcher.open()).toBe(true)
  })
  expect(second.input).toHaveFocus()
})
