import { signal } from '@preact/signals-core'
import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import { workspace } from './contract.ts'
import type { WorkspaceLayoutState } from './layout-state.ts'

export function createLayoutControls(layout: WorkspaceLayoutState, copyShareLink: () => Promise<void>) {
  return factory({
    create() {
      const copied = signal(false)
      let disposed = false
      let resetLabel: ReturnType<typeof setTimeout> | undefined

      function toggleStatusBar() {
        layout.set({ statusBarVisible: !layout.value.peek().statusBarVisible })
      }

      async function copy() {
        await copyShareLink()
        if (disposed) return
        copied.value = true
        clearTimeout(resetLabel)
        resetLabel = setTimeout(() => { copied.value = false }, 2000)
      }

      return {
        exports: undefined,
        items: [
          contributeFrom(workspace.commands, () => ({
            id: 'layout.toggle-status-bar',
            title: layout.value.value.statusBarVisible ? 'Hide status bar' : 'Show status bar',
            keywords: ['layout'],
            run: toggleStatusBar,
          })),
          contribute(workspace.keybindings, {
            command: 'layout.toggle-status-bar', chord: 'mod+alt+b',
          }),
          contributeFrom(workspace.commands, () => ({
            id: 'layout.save',
            title: 'Save as my layout',
            disabled: !layout.shared.value,
            run: layout.save,
          })),
          contributeFrom(workspace.commands, () => ({
            id: 'layout.share',
            title: 'Copy full share link',
            run: copy,
          })),
          contributeFrom(workspace.header, () => ({
            id: 'toggle-status-bar',
            label: layout.value.value.statusBarVisible ? 'Hide status bar' : 'Show status bar',
            action: toggleStatusBar,
            order: 80,
          })),
          contributeFrom(workspace.header, () => ({
            id: 'save-layout',
            label: 'Save as my layout',
            hidden: !layout.shared.value,
            action: layout.save,
            order: 85,
          })),
          contributeFrom(workspace.header, () => ({
            id: 'copy-full-link',
            buttonVariant: 'primary' as const,
            label: copied.value ? 'Link copied' : 'Copy full share link',
            action: copy,
            order: 90,
          })),
        ],
        dispose: () => {
          disposed = true
          clearTimeout(resetLabel)
        },
      }
    },
  })
}
