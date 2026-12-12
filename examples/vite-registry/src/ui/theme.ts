import { effect, signal } from '@preact/signals-core'
import type { ChoiceSetting } from '../settings/contract.ts'
import type { createSettings } from '../settings/settings.ts'

type Theme = 'system' | 'light' | 'dark'
export const themeSetting: ChoiceSetting<Theme> = {
  id: 'appearance.theme', group: 'Appearance', label: 'Theme', defaultValue: 'system',
  options: [
    { label: 'System', value: 'system' },
    { label: 'Light', value: 'light' },
    { label: 'Dark', value: 'dark' },
  ],
}

export function mountAppTheme(root: HTMLElement, settings: Pick<ReturnType<typeof createSettings>, 'observe'>) {
  const preference = matchMedia('(prefers-color-scheme: dark)')
  const systemDark = signal(preference.matches)
  const theme = settings.observe(themeSetting)
  const change = (event: MediaQueryListEvent) => { systemDark.value = event.matches }
  preference.addEventListener('change', change)
  const stop = effect(() => {
    const selection = theme.value
    const dark = selection === 'system' ? systemDark.value : selection === 'dark'
    root.classList.toggle('dark', dark)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#111113' : '#fcfcfd')
  })
  return () => {
    stop()
    preference.removeEventListener('change', change)
  }
}
