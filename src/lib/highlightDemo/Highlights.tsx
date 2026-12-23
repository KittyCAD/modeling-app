import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { CustomIcon } from '@src/components/CustomIcon'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { navigateManufacture } from '@src/lib/manufacturing/openWorkspace'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { selectedTab, isHomePreview } from '@src/lib/workspaces/tabs'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { recentChatsService } from '@src/lib/zookeeper/registry/recentChats'
import { go, step } from './state'
import { project } from './sample.json'
import './highlights.css'

const items = [
  ['Choose project', 'Pick an existing project to work on it with Zookeeper.'],
  [
    'Show toolbar',
    'Open the modeling tools to edit this part right alongside your chat.',
  ],
  [
    'Expand result',
    'Expand the result to inspect it in 3D and revisit earlier runs.',
  ],
  ['Add a Part', 'Add a STEP file to the same quote as your KCL part.'],
]
export function Highlights() {
  useSignals()
  const { registry } = useApp()
  const nav = useRecentChatNavigation()
  const tabs = registry.required(workspaceTabsService)
  const tab = selectedTab(tabs)
  const preview = tab && isHomePreview(tab)
  const current = step.value
  const [message, setMessage] = useState('')
  const [placed, setPlaced] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const entries =
    registry.optional(recentChatsService)?.projects.value ??
    registry.observe(homeProjectEntriesFacet).value
  const sample = entries.find((e) => e.remoteProjectId === project.id)
  useEffect(() => {
    if (current === 0 && preview) go(1)
  }, [current, preview])
  useEffect(() => {
    const noSend = () => setMessage('Sending is off in this local demo.')
    window.addEventListener('highlight-no-send', noSend)
    return () => window.removeEventListener('highlight-no-send', noSend)
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 4000)
    return () => clearTimeout(timer)
  }, [message])
  async function next() {
    setMessage('')
    if (busy) return
    setBusy(true)
    try {
      if (current === 0) {
        if (!sample || !(await nav.open(sample)))
          setMessage('Waiting for the sample project. Try Next again.')
        else go(1)
      } else if (current === 1) go(2)
      else if (current === 2) {
        const state = registry.required(factoryService).peek()
        const active = tabs.selection.peek()
        if (
          !('account' in state) ||
          !active ||
          !tab ||
          tab.scope === 'global' ||
          tab.opening.project.peek().storage?.projectId !== project.id
        ) {
          setMessage('Open Pump flange before starting the sample quote.')
          return
        }
        const root = tab.opening.project.peek().contents.path
        const draft = state.account.draft.peek()
        if (!draft.parts?.length)
          Object.assign(state.account.draft, {
            value: {
              opening: tab.opening,
              parts: [
                {
                  entry: 'main.kcl',
                  source: project.title,
                  files: [],
                  project: {
                    root,
                    id: project.id,
                    version: project.revision,
                    pdfs: [],
                  },
                  specs: {
                    material: 'Aluminum',
                    finish: 'Anodized',
                    quantity: '1',
                    notes: '',
                  },
                },
              ],
            },
          })
        if (await navigateManufacture(registry, { tab: active, show: 'form' }))
          go(3)
        else setMessage('Could not open the sample quote.')
      } else go(4)
    } catch {
      setMessage('This step could not load. Replay to start again.')
    } finally {
      setBusy(false)
    }
  }
  useLayoutEffect(() => {
    const node = box.current
    setPlaced(false)
    if (!node || !items[current]) return
    let anchor: HTMLElement | undefined
    let frame = 0
    function locate() {
      const label = items[current][0]
      const control =
        current === 3
          ? Array.from(
              document.querySelectorAll<HTMLButtonElement>(
                '[data-reading-surface] button'
              )
            ).find((el) => el.textContent?.trim() === label)
          : document.querySelector<HTMLElement>(
              'button[aria-label="' + label + '"]'
            )
      const el =
        control && !control.matches(':disabled')
          ? current === 0
            ? control.parentElement
            : control
          : null
      const rect = el?.getBoundingClientRect()
      const pending =
        current === 1 &&
        (!control || control.matches(':disabled')) &&
        !document.querySelector(
          '[aria-label="Hide toolbar"],[title="Hide toolbar"],[data-testid="toolbar"]'
        )
      setWaiting(pending)
      const show =
        el &&
        rect &&
        rect.width &&
        rect.height &&
        rect.top >= 0 &&
        rect.bottom < innerHeight - 30 &&
        !document.querySelector('dialog:modal,[role="listbox"]') &&
        control?.getAttribute('aria-expanded') !== 'true'
      if (!show || anchor !== el) {
        anchor?.classList.remove('zoo-demo-target')
        anchor = undefined
      }
      if (!node) return
      if (show && el && rect) {
        anchor = el
        el.classList.add('zoo-demo-target')
        const cx = rect.left + rect.width / 2
        const width = node.offsetWidth,
          h = node.offsetHeight
        const side =
          current === 2 &&
          rect.top < h + 22 &&
          rect.right + width + 28 < innerWidth
            ? 'right'
            : current === 0 && rect.left > width + 30
              ? 'left'
              : ''
        const x =
          side === 'right'
            ? rect.right + 15
            : side === 'left'
              ? rect.left - width - 15
              : Math.min(innerWidth - width - 10, Math.max(10, cx - width / 2))
        const above =
          (current === 2 && rect.top > h + 22) ||
          rect.bottom + h + 54 > innerHeight
        const y = side
          ? (rect.top + rect.bottom - h) / 2
          : above
            ? rect.top - 13 - h
            : rect.bottom + 13
        node.dataset.side = side
        node.style.left = x + 'px'
        node.style.top = y + 'px'
        node.style.setProperty(
          '--pin',
          Math.max(14, Math.min(width - 14, cx - x)) + 'px'
        )
        node.dataset.above = String(above)
        node.style.visibility = 'visible'
      } else node.style.visibility = 'hidden'
      setPlaced(!!show)
      frame = window.setTimeout(locate, 110)
    }
    locate()
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && anchor && !event.defaultPrevented) go(4)
    }
    window.addEventListener('keydown', escape)
    return () => {
      clearTimeout(frame)
      anchor?.classList.remove('zoo-demo-target')
      window.removeEventListener('keydown', escape)
    }
  }, [current])
  const advance = (
    <button
      type="button"
      aria-label={current === 3 ? 'Finish tour' : 'Next'}
      disabled={busy}
      onClick={next}
    >
      {current === 3 ? 'Finish tour' : 'Next'}
      {current !== 3 && <CustomIcon name="arrowRight" aria-hidden />}
    </button>
  )
  return (
    <>
      {items[current] && (
        <div
          ref={box}
          key={current}
          role="note"
          className="zoo-demo-tip"
          onPointerDown={(e) => e.preventDefault()}
        >
          <button
            className="demo-x"
            aria-label="Dismiss Highlights"
            onClick={() => go(4)}
          >
            <CustomIcon name="close" />
          </button>
          <div>{items[current][1]}</div>
          <div className="demo-actions">
            <span>{current + 1} of 4</span>
            {advance}
          </div>
        </div>
      )}
      <div className="zoo-demo-footer bg-2 text-2">
        <CustomIcon name="sparkles" />
        <b className="text-default">Highlights</b>
        <span>
          {message || 'Local demo · Sample data · Sending and orders off'}
        </span>
        <div className="flex-1" />
        <button
          onClick={() => {
            localStorage.removeItem('local-highlight-tour')
            location.assign('/home?workspace=home.dashboard')
          }}
        >
          <CustomIcon name="refresh" /> Replay
        </button>
        {!placed && items[current] && (
          <>
            {current + 1} of 4 {waiting ? 'Loading model…' : advance}
          </>
        )}
      </div>
    </>
  )
}
