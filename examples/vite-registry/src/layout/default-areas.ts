import { layoutIcon } from './icons.ts'
import type { AreaType } from './contract.ts'

export const defaultAreas: readonly AreaType[] = [
  {
    id: 'canvas', label: 'Canvas', icon: layoutIcon('area'),
    mount(host) {
      host.classList.add('canvas')
      const face = document.createElement('div')
      face.className = 'smiley'
      face.setAttribute('role', 'img')
      face.setAttribute('aria-label', 'Smiley face')
      face.append(document.createElement('span'))
      host.append(face)
    },
  },
  {
    id: 'workspace-info', label: 'Workspace info', icon: layoutIcon('info'),
    mount(host) {
      const scope = document.createElement('dl')
      scope.className = 'layout-area-info'
      const term = document.createElement('dt')
      term.textContent = 'Scope'
      const value = document.createElement('dd')
      value.textContent = 'Global'
      scope.append(term, value)
      host.append(scope)
    },
  },
]
