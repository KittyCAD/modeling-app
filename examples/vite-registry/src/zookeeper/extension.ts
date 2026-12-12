import { effect } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import { zooEnvironment } from '../auth/zoo.ts'
import { contribute, factory } from '../core/architecture.ts'
import type { FileOperations, FolderResource } from '../file-system/contract.ts'
import { layoutIcon } from '../layout/icons.ts'
import { menuButton } from '../layout/menu.ts'
import { workspace } from '../workspace/contract.ts'
import type { Conversation } from './conversations.ts'
import './style.css'

function mountHistory(host: HTMLElement, auth: AuthService, operations: () => FileOperations, folder?: FolderResource) {
  const panel = document.createElement('section')
  panel.className = 'zookeeper-area'
  const heading = document.createElement('h2')
  heading.textContent = folder ? `Zookeeper · ${folder.name}` : 'Zookeeper'
  panel.append(heading)
  host.append(panel)

  return effect(() => {
    const state = auth.state.value
    const content = document.createElement('div')
    panel.replaceChildren(heading, content)
    if (state.status !== 'signed-in' || state.identity.provider !== 'zoo') {
      content.textContent = 'Sign in with Zoo to see conversation history.'
      return
    }

    const lifetime = new AbortController()
    const { signal } = lifetime
    const list = document.createElement('ul')
    list.setAttribute('aria-label', 'Zookeeper conversations')
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    const history = document.createElement('div')
    history.className = 'zookeeper-history'
    history.setAttribute('aria-label', 'Conversation history')
    const loadMore = menuButton('More conversations', () => { void load() })
    loadMore.hidden = true
    const back = menuButton('Back to conversations', () => {
      replay?.abort()
      history.replaceChildren()
      content.replaceChildren(status, list, loadMore)
      status.textContent = ''
      focused?.focus()
    })
    const rows = new Map<string, HTMLButtonElement>()
    const knownTitles = new Set<string>()
    let projectIds: ReadonlySet<string> | undefined
    let cursor: string | undefined
    let loading = false
    let replay: AbortController | undefined
    let focused: HTMLButtonElement | undefined
    content.replaceChildren(status, list, loadMore)

    function addRow(id: string, fallback: string, summary?: Conversation) {
      let button = rows.get(id)
      if (!button) {
        button = menuButton('', () => {
          focused = rows.get(id)
          void show(id)
        })
        const row = document.createElement('li')
        row.append(button)
        list.append(row)
        rows.set(id, button)
      }
      button.textContent = summary?.prompt.trim().replace(/\s+/g, ' ').slice(0, 140) || fallback
    }

    async function load() {
      if (loading || signal.aborted) return
      loading = true
      loadMore.disabled = true
      status.textContent = 'Loading conversations…'
      const before = cursor
      try {
        const api = await import('./conversations.ts')
        if (folder && projectIds === undefined) {
          projectIds = new Set(await api.readProjectConversations(folder, operations(), zooEnvironment, signal))
          signal.throwIfAborted()
          for (const [index, id] of [...projectIds].reverse().entries()) addRow(id, `Conversation ${index + 1}`)
          if (!projectIds.size) {
            status.textContent = 'No conversations are linked to this project.'
            return
          }
        }
        const page = await api.listConversations(auth, signal, cursor)
        signal.throwIfAborted()
        cursor = page.next
        for (const row of page.items) {
          if (!projectIds || projectIds.has(row.id)) {
            knownTitles.add(row.id)
            addRow(row.id, rows.get(row.id)?.textContent || 'Conversation', row)
          }
        }
        status.textContent = rows.size ? '' : 'No conversations yet.'
        loadMore.hidden = !cursor || !!projectIds && projectIds.size === knownTitles.size
        loadMore.textContent = folder ? 'Look up more titles' : 'More conversations'
      } catch (error) {
        if (signal.aborted) return
        cursor = before
        status.textContent = error instanceof Error ? error.message : String(error)
        loadMore.hidden = false
        loadMore.textContent = 'Retry'
      } finally {
        loading = false
        loadMore.disabled = false
      }
    }

    async function show(id: string) {
      replay?.abort()
      const request = new AbortController()
      replay = request
      const replaySignal = AbortSignal.any([request.signal, signal])
      const messages = document.createElement('ol')
      messages.setAttribute('aria-label', 'Conversation messages')
      const note = document.createElement('p')
      note.setAttribute('role', 'status')
      note.textContent = 'Loading conversation…'
      let older: (() => void) | undefined
      const more = menuButton('Older messages', () => {
        more.disabled = true
        note.textContent = 'Loading older messages…'
        older?.()
      })
      more.hidden = true
      history.replaceChildren(more, note, messages)
      content.replaceChildren(back, history)
      back.focus()
      function report(error: unknown) {
        if (!replaySignal.aborted) note.textContent = error instanceof Error ? error.message : String(error)
        more.hidden = true
      }
      try {
        const { openReplay } = await import('./replay.ts')
        if (replaySignal.aborted) return
        older = openReplay(auth, id, replaySignal, (turns, hasOlder) => {
          messages.prepend(...turns.map(({ speaker, text }) => {
            const line = document.createElement('li')
            const author = document.createElement('strong')
            author.textContent = speaker
            const message = document.createElement('p')
            message.textContent = text
            line.append(author, message)
            return line
          }))
          note.textContent = messages.children.length ? '' : 'No text messages in this part of the conversation.'
          more.hidden = !hasOlder
          more.disabled = false
        }, report)
      } catch (error) { report(error) }
    }

    void load()
    return () => { lifetime.abort(); replay?.abort() }
  })
}

export function createZookeeperExtension(auth: AuthService, operations: () => FileOperations) {
  return factory({
    create: () => ({
      exports: undefined,
      items: [
        contribute(workspace.areaTypes, {
          id: 'zookeeper', label: 'Zookeeper · All conversations', scope: 'global', icon: layoutIcon('recent'),
          mount(host) { return mountHistory(host, auth, operations) },
        }),
        contribute(workspace.areaTypes, {
          id: 'zookeeper-project', label: 'Zookeeper · Project conversations', scope: 'folder', icon: layoutIcon('recent'),
          mount(host, { binding }) {
            if (binding.scope === 'folder') return mountHistory(host, auth, operations, binding.resource.projectRoot ?? binding.resource)
          },
        }),
      ],
    }),
  })
}
