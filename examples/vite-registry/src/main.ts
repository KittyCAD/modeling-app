import { createAuthService } from './auth/service.ts'
import { createSettings } from './settings/settings.ts'
import { mountAppTheme } from './ui/theme.ts'
import { createRecents } from './recents/model.ts'
import { createRegistry } from './core/registry.ts'
import { statePersistence } from './core/state-slice.ts'
import { viewUrl } from './navigation/url-contract.ts'
import type { ViewId } from './navigation/url-contract.ts'
import { createWorkspaceLayoutState } from './workspace/layout-state.ts'
import { workspaceUrl } from './workspace/url.ts'
import { workspaceView } from './workspace/view-descriptor.ts'
import './ui/styles.css'
import './landing.css'

const app = document.querySelector<HTMLElement>('#app')!
const landing = document.querySelector<HTMLElement>('.landing')!
const open = document.querySelector<HTMLButtonElement>('#open-workspace')!
const notice = document.querySelector<HTMLElement>('#landing-notice')!
const layout = createWorkspaceLayoutState()
const settings = createSettings()
mountAppTheme(document.documentElement, settings)
const recents = createRecents()
const auth = createAuthService()
const navigation = createRegistry({ ...viewUrl, ...statePersistence }, [workspaceUrl, layout.extension, recents.persistence])
const slices = navigation.read(statePersistence.slices)
const initialUrl = new URL(location.href)
const initialView = navigation.read(viewUrl.loaders)(initialUrl)
for (const slice of slices) slice.hydrate(initialUrl)
let closeWorkspace: (() => void) | undefined

function publishView(view: ViewId) {
  const current = new URL(location.href)
  const next = navigation.read(viewUrl.publishers)(view, new URL(current))
  for (const slice of slices) slice.clearShare(next)
  if (next.href !== current.href) history.replaceState(history.state, '', next)
}

async function copyFullShareLink() {
  const draft = navigation.read(viewUrl.publishers)(workspaceView.id, new URL(location.href))
  for (const slice of slices) slice.publishShare(draft)
  await navigator.clipboard.writeText(draft.href)
}

function leaveWorkspace() {
  closeWorkspace?.()
  closeWorkspace = undefined
  for (const slice of slices) slice.endVisit()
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
    closeWorkspace = view.mount(app, { leave: leaveWorkspace, layout, copyFullShareLink, auth, recents, settings })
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
if (initialView === workspaceView.id || !initialUrl.hash) void openWorkspace()
