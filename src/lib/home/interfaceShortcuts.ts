import { interfaceShortcuts, shortcutSection } from '@src/lib/home/destinations'
import { useOpenWorkspace } from '@src/lib/home/openWorkspace'
export { interfaceShortcuts, shortcutSection } from '@src/lib/home/destinations'

export function useInterfaceShortcuts() {
  const open = {
    Interface: useOpenWorkspace('Interface'),
    Account: useOpenWorkspace('Account'),
  }
  return interfaceShortcuts.map((shortcut) => ({
    ...shortcut,
    onClick: () => open[shortcutSection(shortcut.target)](shortcut.target),
  }))
}
