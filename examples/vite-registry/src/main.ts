import staticModules from 'virtual:static-contributions'
import { extensionApi } from './extension-api.ts'
import { loadDemoExtension } from './live-extension.ts'
import { createRegistry } from './registry.ts'
import { workspace } from './workspace-contract.ts'
import type { HeaderItem, StatusItem } from './workspace-contract.ts'
import './style.css'

const registry = createRegistry(workspace, staticModules)
const header = document.querySelector<HTMLElement>('.app-header')!
const status = document.querySelector<HTMLElement>('.status-bar')!
const notice = document.querySelector<HTMLElement>('.notice')!
let loaded = false
let loading = false

function renderItem(item: HeaderItem | StatusItem) {
  const button = 'action' in item && item.action === 'toggle-demo'
  const node = document.createElement(button ? 'button' : 'span')
  node.className = 'item'
  if (item.appearance) node.classList.add(item.appearance)
  node.dataset.item = item.id
  node.textContent = item.label
  if (node instanceof HTMLButtonElement) {
    node.type = 'button'
    node.disabled = loading
    node.textContent = loading ? 'Loading…' : loaded ? 'Unload extension' : item.label
    node.addEventListener('click', toggleDemo)
  }
  return node
}

function render() {
  const restoreFocus = header.querySelector('[data-item="open-demo"]:focus') !== null
  header.replaceChildren(...registry.read(workspace.header).map(renderItem))
  status.replaceChildren(...registry.read(workspace.status).map(renderItem))
  if (restoreFocus) header.querySelector('button')?.focus()
}

async function toggleDemo() {
  notice.hidden = true
  if (loaded) {
    loaded = false
    registry.replaceLive()
    return
  }

  loading = true
  render()
  try {
    const module = await loadDemoExtension()
    registry.replaceLive(module.activate(extensionApi))
    loaded = true
  } catch (error) {
    notice.textContent = error instanceof Error ? error.message : String(error)
    notice.hidden = false
  } finally {
    loading = false
    render()
    header.querySelector('button')?.focus()
  }
}

registry.observe(render)
render()
