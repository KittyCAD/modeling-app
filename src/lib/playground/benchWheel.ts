import './benchWheel.css'
import type {
  BenchMenu,
  BenchAction,
} from '@src/lib/playground/workshopProject'

type ProjectAction = Exclude<BenchAction, 'close'>
type DialAction = {
  action: ProjectAction
  name: string
  lines: readonly string[]
  icon: string
}

// Clockwise from twelve o’clock. Icons use a 24 × 24 drawing grid.
const dialActions: readonly DialAction[] = [
  {
    action: 'inspect',
    name: 'Inspect',
    lines: ['Inspect'],
    icon: 'M16.5 10a6.5 6.5 0 1 0-13 0 6.5 6.5 0 0 0 13 0ZM14.7 14.7 21 21M7 10h6m-3-3v6',
  },
  {
    action: 'open',
    name: 'Open in Modeling',
    lines: ['Open in', 'Modeling'],
    icon: 'm12 2.5 8.5 4.7v9.6L12 21.5l-8.5-4.7V7.2Zm0 9.5 8.5-4.8M12 12 3.5 7.2m8.5 4.8v9.5',
  },
  {
    action: 'choose',
    name: 'Open a different project',
    lines: ['Open a', 'different', 'project'],
    icon: 'M3 18V6h6l2 2h10v4M3 18l2.5-7H17m-14 7h9m3-1h7m-3-3 3 3-3 3',
  },
]

const svgNS = 'http://www.w3.org/2000/svg'
const classBase = 'pw-bench-wheel'
const viewSize = 300
const center = viewSize / 2
const innerRadius = 52
const outerRadius = 139
const sectorAngle = 360 / dialActions.length
let nextId = 0

function svg<Tag extends keyof SVGElementTagNameMap>(
  tag: Tag,
  attrs: Record<string, string | number> = {}
): SVGElementTagNameMap[Tag] {
  const element = document.createElementNS(svgNS, tag)
  for (const [name, value] of Object.entries(attrs))
    element.setAttribute(name, String(value))
  return element
}

function polar(radius: number, degrees: number): [number, number] {
  const angle = ((degrees % 360) * Math.PI) / 180
  const round = (n: number) => Number(n.toFixed(4))
  return [
    round(center + radius * Math.sin(angle)),
    round(center - radius * Math.cos(angle)),
  ]
}

function sectorPath(midAngle: number) {
  const start = midAngle - sectorAngle / 2
  const end = midAngle + sectorAngle / 2
  const outerStart = polar(outerRadius, start).join(' ')
  const outerEnd = polar(outerRadius, end).join(' ')
  const innerEnd = polar(innerRadius, end).join(' ')
  const innerStart = polar(innerRadius, start).join(' ')
  return `M ${outerStart} A ${outerRadius} ${outerRadius} 0 0 1 ${outerEnd} L ${innerEnd} A ${innerRadius} ${innerRadius} 0 0 0 ${innerStart} Z`
}

function ring(radius: number, part: string) {
  return svg('circle', {
    cx: center,
    cy: center,
    r: radius,
    class: `${classBase}__${part}`,
    'aria-hidden': 'true',
  })
}

export function createBenchWheel(
  hud: HTMLElement,
  act: (action: BenchAction) => void
) {
  const id = `${classBase}-${++nextId}`
  const root = document.createElement('div')
  root.className = classBase

  const menuElement = document.createElement('div')
  menuElement.className = `${classBase}__menu`
  menuElement.tabIndex = -1
  menuElement.setAttribute('role', 'menu')
  menuElement.setAttribute('aria-label', 'Workbench actions')
  menuElement.setAttribute('aria-describedby', `${id}-project`)

  const dial = svg('svg', {
    class: `${classBase}__dial`,
    viewBox: `0 0 ${viewSize} ${viewSize}`,
    width: viewSize,
    height: viewSize,
    role: 'presentation',
  })
  dial.append(ring(148, 'plate'), ring(146.5, 'bezel'))
  const ticks = svg('g', { 'aria-hidden': 'true' })
  for (let i = 0; i < 36; i++) {
    const major = i % 6 === 0
    const [x1, y1] = polar(major ? 140.75 : 142.25, i * 10)
    const [x2, y2] = polar(145, i * 10)
    ticks.append(
      svg('line', {
        x1,
        y1,
        x2,
        y2,
        class: `${classBase}__tick${major ? ` ${classBase}__tick--major` : ''}`,
      })
    )
  }
  dial.append(ticks)

  const items = dialActions.map((definition, index) => {
    const midAngle = index * sectorAngle
    const group = svg('g', {
      class: `${classBase}__item`,
      id: `${id}-${definition.action}`,
    })
    // The painted path is also the only pointer target for this action.
    const wedge = svg('path', {
      class: `${classBase}__wedge`,
      d: sectorPath(midAngle),
    })
    const [x, y] = polar(87, midAngle)
    const art = svg('g', {
      class: `${classBase}__art`,
      transform: `translate(${x} ${y})`,
      'aria-hidden': 'true',
    })
    art.append(
      svg('path', {
        class: `${classBase}__icon`,
        d: definition.icon,
        transform: 'translate(-12 -28)',
      })
    )
    definition.lines.forEach((line, row) => {
      const label = svg('text', {
        class: `${classBase}__label`,
        x: 0,
        y: (definition.lines.length === 3 ? 8 : 13) + row * 12,
      })
      label.textContent = line
      art.append(label)
    })
    group.append(wedge, art)
    dial.append(group)
    return { ...definition, group, wedge }
  })

  dial.append(ring(innerRadius, 'hub'))
  const hub = svg('foreignObject', { x: 106, y: 117, width: 88, height: 66 })
  const hubCopy = document.createElement('div')
  hubCopy.className = `${classBase}__hub-copy`
  const maker = document.createElement('span')
  maker.className = `${classBase}__maker`
  maker.setAttribute('aria-hidden', 'true')
  const project = document.createElement('span')
  project.className = `${classBase}__project`
  project.id = `${id}-project`
  hubCopy.append(maker, project)
  hub.append(hubCopy)
  dial.append(
    hub,
    svg('line', {
      x1: 144,
      y1: 188,
      x2: 156,
      y2: 188,
      class: `${classBase}__hub-rule`,
      'aria-hidden': 'true',
    })
  )
  menuElement.append(dial)

  const issue = document.createElement('p')
  issue.className = `${classBase}__issue`
  issue.setAttribute('role', 'status')
  issue.setAttribute('aria-atomic', 'true')
  root.append(menuElement, issue)

  let currentMenu: BenchMenu | null = null
  let selected: ProjectAction = 'inspect'
  let lastScroll = -Infinity

  function available(action: ProjectAction) {
    return (
      currentMenu !== null && (action !== 'choose' || currentMenu.canChoose)
    )
  }

  function select(action: ProjectAction) {
    if (!available(action)) return
    selected = action
    for (const item of items) {
      if (item.action === selected) {
        item.group.setAttribute('aria-current', 'true')
        menuElement.setAttribute('aria-activedescendant', item.group.id)
      } else {
        item.group.removeAttribute('aria-current')
      }
    }
  }

  function step(delta: number) {
    const enabled = items.filter((item) => available(item.action))
    if (enabled.length === 0) return
    const index = enabled.findIndex((item) => item.action === selected)
    select(enabled[(index + delta + enabled.length) % enabled.length].action)
  }

  function activate(action: ProjectAction) {
    // Keep Play's project request inside the trusted click or keydown handler.
    if (!currentMenu || currentMenu.busy || !available(action)) return
    act(action)
  }

  for (const item of items) {
    item.wedge.addEventListener('pointermove', (event) => {
      if (!currentMenu?.busy && (event.movementX || event.movementY))
        select(item.action)
    })
    item.group.addEventListener('click', () => {
      if (!available(item.action)) return
      menuElement.focus({ preventScroll: true })
      select(item.action)
      activate(item.action)
    })
  }

  root.addEventListener('click', (event) => {
    if (event.target === root) act('close')
  })
  root.addEventListener(
    'wheel',
    (event) => {
      if (!currentMenu || currentMenu.busy || !event.deltaY || event.ctrlKey)
        return
      event.preventDefault()
      event.stopPropagation()
      if (
        event.deltaMode === 0 &&
        Math.abs(event.deltaY) < 80 &&
        event.timeStamp - lastScroll < 125
      )
        return
      lastScroll = event.timeStamp
      step(event.deltaY > 0 ? 1 : -1)
    },
    { passive: false }
  )

  menuElement.addEventListener('keydown', (event) => {
    if (
      !currentMenu ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return
    const key = event.key.toLowerCase()
    const forward = key === 'arrowright' || key === 'arrowdown'
    const backward = key === 'arrowleft' || key === 'arrowup'
    const confirm =
      key === 'e' || key === 'enter' || key === ' ' || event.code === 'Space'
    if (!forward && !backward && !confirm && key !== 'escape') return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || currentMenu.busy) return
    if (key === 'escape') act('close')
    else if (forward || backward) step(forward ? 1 : -1)
    else activate(selected)
  })

  return function show(menu: BenchMenu | null) {
    const opening = currentMenu === null
    currentMenu = menu
    if (!menu) {
      root.remove()
      return
    }

    maker.textContent = menu.busy ? 'WORKING…' : 'PINEWATER / KCL'
    menuElement.setAttribute('aria-busy', String(menu.busy))
    project.textContent = menu.title
    project.title = menu.title
    if (issue.textContent !== menu.issue) issue.textContent = menu.issue
    for (const item of items) {
      const enabled = available(item.action)
      item.group.classList.toggle('is-unavailable', !enabled)
      if (enabled) {
        item.group.setAttribute('role', 'menuitem')
        item.group.setAttribute('aria-label', item.name)
        item.group.setAttribute('aria-disabled', String(menu.busy))
        item.group.removeAttribute('aria-hidden')
      } else {
        item.group.removeAttribute('role')
        item.group.removeAttribute('aria-label')
        item.group.removeAttribute('aria-disabled')
        item.group.setAttribute('aria-hidden', 'true')
      }
    }
    select(opening || !available(selected) ? 'inspect' : selected)

    if (opening) {
      lastScroll = -Infinity
      hud.append(root)
      menuElement.focus({ preventScroll: true })
    }
  }
}
