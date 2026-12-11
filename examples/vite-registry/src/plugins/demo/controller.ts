import { signal } from '@preact/signals-core'
import { contributeFrom, factory } from '../../core/architecture.ts'
import type { createPluginRuntime } from '../../core/plugin-runtime.ts'
import { workspace } from '../../workspace/contract.ts'

const labels = {
  idle: 'Load extension',
  loading: 'Loading…',
  loaded: 'Unload extension',
}

export function createDemoControls(runtime: ReturnType<typeof createPluginRuntime>) {
  return factory({
    create() {
      const id = 'demo'
      const entry = new URL(import.meta.env.BASE_URL + 'live-extension/index.ts', location.href)
      const state = signal<keyof typeof labels>('idle')
      let disposed = false

      async function toggle() {
        const current = state.peek()
        if (disposed || current === 'loading') return
        if (current === 'loaded') {
          runtime.unload(id)
          state.value = 'idle'
          return
        }

        state.value = 'loading'
        try {
          await runtime.load(id, entry)
          if (!disposed) state.value = 'loaded'
        } catch (error) {
          if (!disposed) state.value = 'idle'
          throw error
        }
      }

      return {
        exports: undefined,
        items: [
          contributeFrom(workspace.commands, () => ({
            id: 'demo.toggle',
            title: state.value === 'loaded' ? 'Unload demo extension' : 'Load demo extension',
            disabled: state.value === 'loading',
            run: toggle,
          })),
          contributeFrom(workspace.header, () => ({
            id: 'open-demo',
            label: labels[state.value],
            action: toggle,
            disabled: state.value === 'loading',
            order: 100,
          })),
        ],
        dispose: () => { disposed = true },
      }
    },
  })
}
