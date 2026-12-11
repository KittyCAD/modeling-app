import { workspaceView } from './workspace/view-descriptor.ts'
import './landing.css'

const app = document.querySelector<HTMLElement>('#app')!
const landing = document.querySelector<HTMLElement>('.landing')!
const open = document.querySelector<HTMLButtonElement>('#open-workspace')!
const notice = document.querySelector<HTMLElement>('#landing-notice')!
let closeWorkspace: (() => void) | undefined

function leaveWorkspace() {
  closeWorkspace?.()
  closeWorkspace = undefined
  app.replaceChildren(landing)
  open.focus()
}

open.addEventListener('click', async () => {
  open.disabled = true
  open.textContent = 'Opening…'
  notice.hidden = true
  try {
    const view = await workspaceView.load()
    closeWorkspace = view.mount(app, leaveWorkspace)
  } catch (error) {
    notice.textContent = error instanceof Error ? error.message : String(error)
    notice.hidden = false
  } finally {
    open.disabled = false
    open.textContent = 'Open Workspace'
    if (landing.isConnected) open.focus()
  }
})
