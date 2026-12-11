import { createRegistry } from './core/registry.ts'
import { viewUrl } from './navigation/url-contract.ts'
import type { ViewId } from './navigation/url-contract.ts'
import { workspaceUrl } from './workspace/url.ts'
import { workspaceView } from './workspace/view-descriptor.ts'
import './landing.css'

const app = document.querySelector<HTMLElement>('#app')!
const landing = document.querySelector<HTMLElement>('.landing')!
const open = document.querySelector<HTMLButtonElement>('#open-workspace')!
const notice = document.querySelector<HTMLElement>('#landing-notice')!
const navigation = createRegistry(viewUrl, [workspaceUrl])
const initialView = navigation.read(viewUrl.loaders)(new URL(location.href))
let closeWorkspace: (() => void) | undefined

function publishView(view: ViewId) {
  const current = new URL(location.href)
  const next = navigation.read(viewUrl.publishers)(view, current)
  if (next.href !== current.href) history.replaceState(history.state, '', next)
}

function leaveWorkspace() {
  closeWorkspace?.()
  closeWorkspace = undefined
  app.replaceChildren(landing)
  publishView('landing')
  open.focus()
}

async function openWorkspace() {
  open.disabled = true
  open.textContent = 'Opening…'
  notice.hidden = true
  try {
    const view = await workspaceView.load()
    closeWorkspace = view.mount(app, leaveWorkspace)
    publishView(workspaceView.id)
  } catch (error) {
    notice.textContent = error instanceof Error ? error.message : String(error)
    notice.hidden = false
  } finally {
    open.disabled = false
    open.textContent = 'Open Workspace'
    if (landing.isConnected) open.focus()
  }
}

open.addEventListener('click', openWorkspace)
if (initialView === workspaceView.id) void openWorkspace()
