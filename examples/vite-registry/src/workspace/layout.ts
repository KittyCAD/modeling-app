import { factory } from '../core/architecture.ts'

const canvas = factory({
  create() {
    const element = document.createElement('main')
    element.className = 'layout-host'
    element.setAttribute('aria-label', 'Workspace layout')
    return { exports: element, dispose: () => element.remove() }
  },
})

export const workspaceLayout = factory({
  dependencies: { canvas },
  create({ canvas }) {
    const root = document.createElement('div')
    root.className = 'workspace-view'
    const header = document.createElement('header')
    header.className = 'bar app-header'
    header.setAttribute('aria-label', 'Workspace toolbar')
    const status = document.createElement('footer')
    status.className = 'bar status-bar'
    status.setAttribute('aria-label', 'Workspace status')
    const notice = document.createElement('div')
    notice.className = 'ui-notice'
    notice.setAttribute('role', 'status')
    notice.hidden = true
    root.append(header, canvas, status, notice)
    return { exports: { root, header, layoutHost: canvas, status, notice }, dispose: () => root.remove() }
  },
})
