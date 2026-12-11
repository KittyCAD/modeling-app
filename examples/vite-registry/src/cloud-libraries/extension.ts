import { layoutIcon } from '../layout/icons.ts'
import { effect } from '@preact/signals-core'
import type { AuthService } from '../auth/contract.ts'
import type { ResourceWorkspaceService } from '../resource-workspaces/contract.ts'
import { contribute, factory } from '../core/architecture.ts'
import { menuButton } from '../layout/menu.ts'
import { buttonVariants } from '../ui/button.ts'
import { workspace } from '../workspace/contract.ts'
import { listLibraries, listProjects } from './api.ts'
import type { CloudLibrary, CloudProject, CursorPage } from './api.ts'
import { createPager } from './pager.ts'
import { openCloudProject } from './project-files.ts'
import './style.css'

function mountCollection<T extends CloudProject>({
  label, searchLabel, load, render,
}: {
  label: string
  searchLabel: string
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>
  render: (item: T) => HTMLElement
}) {
  const root = document.createElement('section')
  root.className = 'cloud-collection'
  const heading = document.createElement('h2')
  heading.textContent = label

  const form = document.createElement('form')
  form.className = 'cloud-search'
  form.setAttribute('role', 'search')
  const input = document.createElement('input')
  input.type = 'search'
  input.placeholder = searchLabel
  input.setAttribute('aria-label', searchLabel)
  const search = document.createElement('button')
  search.type = 'submit'
  search.className = buttonVariants({ variant: 'outline' })
  search.textContent = 'Search'
  form.append(input, search)
  const list = document.createElement('ul')
  list.className = 'cloud-results'
  list.setAttribute('aria-label', label)
  const notice = document.createElement('p')
  notice.className = 'cloud-notice'
  notice.setAttribute('role', 'status')

  const pager = createPager(load)
  const retry = menuButton('Retry', () => { void pager.retry() })
  const navigation = document.createElement('nav')
  navigation.className = 'cloud-pagination'
  navigation.setAttribute('aria-label', `${label} pagination`)
  const previous = menuButton('Previous', () => { void pager.previous() })
  const position = document.createElement('span')
  const next = menuButton('Next', () => { void pager.next() })
  navigation.append(previous, position, next)
  root.append(heading, form, notice, retry, list, navigation)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void pager.search(input.value)
  })

  const stop = effect(() => {
    const state = pager.state.value
    const busy = state.status === 'loading'
    list.setAttribute('aria-busy', String(busy))
    if (busy) notice.textContent = state.query ? 'Searching…' : 'Loading…'
    else if (state.status === 'error') notice.textContent = state.error ?? 'Could not load this page.'
    else if (state.items.length) notice.textContent = ''
    else if (state.query) notice.textContent = state.hasNext ? 'No matches in this batch.' : 'No further matches.'
    else notice.textContent = 'Nothing to show.'
    retry.hidden = state.status !== 'error'
    position.textContent = `Page ${state.number}`
    previous.disabled = busy || !state.hasPrevious
    next.disabled = busy || !state.hasNext
    next.textContent = state.hasNext && state.query && !state.items.length ? 'Continue search' : 'Next'
    list.replaceChildren(...state.items.map((item) => {
      const row = document.createElement('li')
      row.append(render(item))
      return row
    }))
  })
  void pager.search('')

  return {
    root,
    focus: () => input.focus(),
    dispose() {
      stop()
      pager.dispose()
      root.remove()
    },
  }
}

function summary(item: CloudProject, scope?: string) {
  const text = document.createElement('span')
  text.className = 'cloud-summary'
  const name = document.createElement('strong')
  name.textContent = item.name
  text.append(name)
  if (item.description) {
    const description = document.createElement('small')
    description.textContent = item.description
    text.append(description)
  }
  if (scope) {
    const badge = document.createElement('small')
    badge.textContent = scope
    text.append(badge)
  }
  return text
}

function mountCloudLibraries(
  host: HTMLElement,
  auth: AuthService,
  resources: ResourceWorkspaceService,
  selection: { library?: CloudLibrary },
) {
  const browser = document.createElement('div')
  browser.className = 'cloud-browser'
  let projects: ReturnType<typeof mountCollection<CloudProject>> | undefined
  const back = menuButton('Back to libraries', () => {
    selection.library = undefined
    projects?.dispose()
    projects = undefined
    back.hidden = true
    libraries.root.hidden = false
    libraries.focus()
  })
  back.hidden = true

  const libraries = mountCollection({
    label: 'Cloud libraries',
    searchLabel: 'Search cloud libraries',
    load: (cursor, signal) => listLibraries(auth, cursor, signal),
    render(library) {
      const row = menuButton('', () => openLibrary(library))
      row.classList.add('cloud-library-row')
      row.append(summary(library, library.organization ? 'Organization' : 'Personal'))
      return row
    },
  })
  const notice = document.createElement('p')
  notice.className = 'cloud-notice'
  notice.setAttribute('role', 'status')
  browser.append(back, notice, libraries.root)
  host.append(browser)

  function openLibrary(library: CloudLibrary, focus = true) {
    selection.library = library
    libraries.root.hidden = true
    back.hidden = false
    projects?.dispose()
    projects = mountCollection({
      label: library.name,
      searchLabel: 'Search projects',
      load: (cursor, signal) => listProjects(auth, library, cursor, signal),
      render(project) {
        const row = menuButton('', () => {
          notice.textContent = `Opening ${project.name}…`
          void resources.openFrom((signal) => openCloudProject(auth, project, signal)).then(() => {
            notice.textContent = ''
          }).catch((error: unknown) => {
            notice.textContent = error instanceof Error ? error.message : String(error)
          })
        })
        row.classList.add('cloud-library-row')
        row.append(summary(project))
        return row
      },
    })
    browser.append(projects.root)
    if (focus) projects.focus()
  }

  if (selection.library) openLibrary(selection.library, false)

  return () => {
    projects?.dispose()
    libraries.dispose()
    browser.remove()
  }
}

export function createCloudLibrariesExtension(auth: AuthService, resources: ResourceWorkspaceService) {
  let identity: string | undefined
  const selection: { library?: CloudLibrary } = {}
  return factory({
    create: () => ({
      exports: undefined,
      items: [contribute(workspace.areaTypes, {
        id: 'cloud-libraries', label: 'Cloud libraries', icon: layoutIcon('libraries'), scope: 'global',
        mount(host) {
          const state = auth.state.peek()
          if (state.status !== 'signed-in') return
          const account = JSON.stringify([state.identity.provider, state.identity.id])
          if (account !== identity) selection.library = undefined
          identity = account
          return mountCloudLibraries(host, auth, resources, selection)
        },
      })],
    }),
  })
}
