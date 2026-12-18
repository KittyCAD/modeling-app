import { Registry, provide } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { DefaultLayoutPaneID as Pane } from '@src/lib/layout/configs/default'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  KEYMAP_SCHEMA_VERSION,
  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE,
  keymapService,
} from '@src/registry/contracts/keymap'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import keymapExtension from '@src/registry/extensions/keymap'
import { machineManagerExtension } from '@src/registry/extensions/machineManager'
import {
  projectPaneCommands,
  projectPaneService,
} from '@src/lib/projectSession/registry/paneCommands'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({
    version: KEYMAP_SCHEMA_VERSION,
    bindings: [],
  }),
  writeUserKeymapFile: async () => {},
}))

it('routes remapped pane shortcuts only to a mounted project outside text inputs', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([
    provide(fileOperationsService, testFileOperations),
    provideWasmPromise(() => new Promise<ModuleType>(() => {})),
    machineManagerExtension,
    commandsExtension,
    keymapExtension,
    projectPaneCommands,
  ])
  const panes = registry.required(projectPaneService)
  const keymap = registry.required(keymapService)
  const toggle = vi.fn()
  const detach = panes.attach({ toggle, showDebugPanel: false, openPanes: [] })
  const scene = document.createElement('div')
  const code = document.createElement('div')
  code.className = 'cm-editor'
  const input = document.createElement('textarea')
  scene.append(code, input)
  document.body.append(scene)
  onTestFinished(() => scene.remove())
  function press(element: HTMLElement, key: string) {
    const event = new KeyboardEvent('keydown', {
      key,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    element.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(press(scene, 'f')).toBe(true)
  expect(toggle).toHaveBeenCalledWith(Pane.Files)
  toggle.mockClear()
  await keymap.addUserBinding({
    command: 'project.toggle-pane.files',
    keystrokes: ['shift+j'],
    when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
  })
  expect(panes.shortcuts.value.get(Pane.Files)).toEqual(['shift+j'])
  expect(press(scene, 'f')).toBe(false)
  expect(press(scene, 'd')).toBe(false)
  expect(press(code, 'j')).toBe(false)
  expect(press(input, 'j')).toBe(false)
  expect(toggle).not.toHaveBeenCalled()
  expect(press(scene, 'j')).toBe(true)
  expect(toggle).toHaveBeenCalledWith(Pane.Files)
  detach()
  expect(press(scene, 'j')).toBe(false)
  expect(toggle).toHaveBeenCalledOnce()
})

it('reveals a pane in the mounted layout and releases it on detach', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  await registry.configure([projectPaneCommands])
  const panes = registry.required(projectPaneService)
  const toggle = vi.fn()
  const detach = panes.attach({
    toggle,
    showDebugPanel: false,
    openPanes: [Pane.Code],
  })
  expect(panes.isOpen(Pane.Code)).toBe(true)
  expect(panes.isOpen(Pane.Zookeeper)).toBe(false)
  panes.setOpen(Pane.Zookeeper, true)
  expect(toggle).toHaveBeenCalledExactlyOnceWith(Pane.Zookeeper, true)
  detach()
  expect(panes.isOpen(Pane.Code)).toBe(false)
  panes.setOpen(Pane.Zookeeper, false)
  expect(toggle).toHaveBeenCalledOnce()
})
