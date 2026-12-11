import staticModules from 'virtual:static-contributions'
import { loadDemoExtension } from './live-extension.js'
import { createRegistry, facets } from './registry.js'
import './style.css'

const registry = createRegistry(staticModules)
const header = document.querySelector('.app-header')
const status = document.querySelector('.status-bar')
const notice = document.querySelector('.notice')
let loaded = false
let loading = false

function renderItem(item) {
  const node = document.createElement(item.action ? 'button' : 'span')
  node.className = 'item'
  if (item.appearance) node.classList.add(item.appearance)
  node.dataset.item = item.id
  node.textContent = item.label
  if (item.action === 'toggle-demo') {
    node.type = 'button'
    node.disabled = loading
    node.textContent = loading ? 'Loading…' : loaded ? 'Unload extension' : item.label
    node.addEventListener('click', toggleDemo)
  }
  return node
}

function render() {
  const restoreFocus = document.activeElement?.dataset.item === 'open-demo'
  header.replaceChildren(...registry.read(facets.header).map(renderItem))
  status.replaceChildren(...registry.read(facets.status).map(renderItem))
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
    registry.replaceLive(module)
    loaded = true
  } catch (error) {
    notice.textContent = error.message
    notice.hidden = false
  } finally {
    loading = false
    render()
    header.querySelector('button')?.focus()
  }
}

registry.observe(render)
render()
