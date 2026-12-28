import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page, Route } from '@playwright/test'
import {
  cloudProjectResponse,
  projectToml,
  projectFileId,
  zipProject,
  type CloudProject,
  type ProjectFiles,
} from '@e2e/playwright/lib/cloudProjectTestUtils'

const projectId = '12902000-0000-4000-8000-000000000091'
const mockedModelingContexts = new WeakSet<BrowserContext>()

export async function mockProjectEvents(page: Page) {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (!url.endsWith('/user/events')) return fetch(input, init)
      const stream = new ReadableStream({
        start(controller) {
          const send = (data: string) =>
            controller.enqueue(new TextEncoder().encode(data))
          send('event: ready\ndata: {}\n\n')
          const change = (event: Event) => {
            if (event instanceof CustomEvent)
              send(
                'event: project_changed\ndata: ' +
                  JSON.stringify(event.detail) +
                  '\n\n'
              )
          }
          window.addEventListener('test-project-change', change, {
            signal: init?.signal ?? undefined,
          })
        },
      })
      return new Response(stream, {
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }
  })
  return (projectId: string) =>
    page.evaluate(
      ({ projectId, eventId }) => {
        window.dispatchEvent(
          new CustomEvent('test-project-change', {
            detail: {
              type: 'project_changed',
              project_id: projectId,
              id: eventId,
              created_at: new Date().toISOString(),
              revision: 'an older notification',
            },
          })
        )
      },
      { projectId, eventId: randomUUID() }
    )
}

export async function uploadedProject(route: Route) {
  const request = route.request()
  const body = request.postDataBuffer()
  if (!body) throw new Error('Missing upload body')
  const form = await new Request(request.url(), {
    method: 'POST',
    headers: request.headers(),
    body: new Uint8Array(body).buffer,
  }).formData()
  const files: ProjectFiles = {}
  for (const [name, value] of form.entries()) {
    if (name !== 'body' && typeof value !== 'string') {
      const data = Buffer.from(await value.arrayBuffer())
      const text = data.toString('utf8')
      files[name] = data.equals(Buffer.from(text)) ? text : data
    }
  }
  const metadataPart = form.get('body')
  if (!(metadataPart instanceof Blob))
    throw new Error('Missing upload metadata')
  const metadata = JSON.parse(await metadataPart.text()) as {
    title: string
    expected_revision?: string
    deleted_paths?: string[]
  }
  return { title: metadata.title, files, metadata }
}

export async function mockCloudStorage(
  context: BrowserContext,
  {
    additionalProjects = [],
    mockModeling = true,
    startEmpty = false,
    beforeCreate,
  }: {
    additionalProjects?: CloudProject[]
    mockModeling?: boolean
    startEmpty?: boolean
    beforeCreate?: () => Promise<void>
  } = {}
) {
  if (context.browser()?.browserType().name() === 'webkit') {
    await context.addInitScript(() => {
      const fetch = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const request = new Request(
          input instanceof Request ? input.clone() : input,
          init
        )
        if (
          /\/user\/projects(?:\/[^/]+)?\/?$/.test(
            new URL(request.url).pathname
          ) &&
          ['POST', 'PUT'].includes(request.method) &&
          request.headers.get('content-type')?.startsWith('multipart/form-data')
        ) {
          // WebKit's request interception omits Blob parts; preserve their encoded bytes.
          const body = await request.clone().arrayBuffer()
          return fetch(new Request(request, { body }))
        }
        return fetch(input, init)
      }
    })
  }
  if (mockModeling) {
    await context.routeWebSocket('**/ws/modeling/commands**', () => {})
    mockedModelingContexts.add(context)
  } else if (mockedModelingContexts.has(context)) {
    // Electron reuses its context; a prior mock must not block real modeling.
    await context.routeWebSocket('**/ws/modeling/commands**', (socket) => {
      socket.connectToServer()
    })
    mockedModelingContexts.delete(context)
  }
  const project: CloudProject = {
    id: projectId,
    title: 'Cloud memory model',
    revision: '1',
    files: {
      'main.kcl': '@settings(kclVersion = 3.0)\n',
      'parts/note.md': 'original',
      'project.toml': projectToml('Cloud memory model'),
    },
  }
  const projects = startEmpty ? [] : [project, ...additionalProjects]
  const creates: CloudProject[] = []
  const uploads: string[] = []
  const downloads: string[] = []
  const deletions: { parentRevision: string; paths: string[] }[] = []
  const reads = { metadata: 0, downloads: 0 }
  const downloadRequests: {
    revision: string
    paths: string[]
    selected: boolean
  }[] = []
  const versions = new Map<string, CloudProject>()
  const remember = (entry: CloudProject) => {
    const key = `${entry.id}/${entry.revision}`
    if (!versions.has(key)) versions.set(key, structuredClone(entry))
  }
  await context.route('**/user/events', (route) =>
    route.fulfill({ status: 204 })
  )
  const user = {
    id: '12902000-0000-4000-8000-000000000001',
    username: 'playwright',
    name: 'Playwright',
    email: 'playwright@example.com',
    image: '',
    created_at: '2026-09-01T12:00:00Z',
    updated_at: '2026-09-01T12:00:00Z',
  }
  await context.route('**/user', (route) => route.fulfill({ json: user }))
  await context.route('**/user/projects**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const requestedProject = projects.find((entry) =>
      url.pathname.startsWith(`/user/projects/${entry.id}`)
    )
    if (url.pathname === '/user/projects' && request.method() === 'POST') {
      const upload = await uploadedProject(route)
      const created: CloudProject = {
        id: randomUUID(),
        revision: '1',
        ...upload,
      }
      creates.push(created)
      await beforeCreate?.()
      projects.push(created)
      return route.fulfill({ status: 201, json: cloudProjectResponse(created) })
    }
    if (url.pathname === '/user/projects')
      return route.fulfill({
        json: { items: projects.map(cloudProjectResponse), next_page: null },
      })
    if (!requestedProject) return route.fulfill({ status: 404 })
    remember(requestedProject)
    const version = url.pathname.match(/\/versions\/([^/]+)/)?.[1]
    const snapshot = version
      ? versions.get(`${requestedProject.id}/${version}`)
      : requestedProject
    if (!snapshot) return route.fulfill({ status: 404 })
    if (url.pathname.endsWith('/thumbnail')) {
      const thumbnail = snapshot.files['thumbnail.png']
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.isBuffer(thumbnail)
          ? thumbnail
          : Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
              'base64'
            ),
      })
    }
    if (url.pathname.endsWith('/download')) {
      reads.downloads += 1
      downloads.push(requestedProject.id)
      const requestedIds = url.searchParams.get('file_ids')?.split(',')
      const selected = Object.entries(snapshot.files).filter(
        ([path]) =>
          !requestedIds || requestedIds.includes(projectFileId(snapshot, path))
      )
      if (requestedIds && selected.length !== new Set(requestedIds).size)
        return route.fulfill({
          status: 400,
          json: { message: 'Invalid file selection' },
        })
      downloadRequests.push({
        revision: snapshot.revision,
        paths: selected.map(([path]) => path),
        selected: Boolean(requestedIds),
      })
      return route.fulfill({
        contentType: 'application/zip',
        body: await zipProject(Object.fromEntries(selected)),
      })
    }
    if (version)
      return route.fulfill({
        json: { ...cloudProjectResponse(snapshot), id: snapshot.revision },
      })
    if (request.method() === 'PUT') {
      const upload = await uploadedProject(route)
      uploads.push(upload.metadata.expected_revision ?? '')
      if (upload.metadata.expected_revision !== requestedProject.revision)
        return route.fulfill({
          status: 409,
          json: { message: 'Revision changed' },
        })
      if (upload.metadata.deleted_paths?.length)
        deletions.push({
          parentRevision: requestedProject.revision,
          paths: upload.metadata.deleted_paths,
        })
      requestedProject.files = upload.files
      requestedProject.title = upload.title
      requestedProject.revision = String(Number(requestedProject.revision) + 1)
    }
    if (request.method() === 'DELETE') {
      projects.splice(projects.indexOf(requestedProject), 1)
      return route.fulfill({ status: 204 })
    }
    if (request.method() === 'GET') reads.metadata += 1
    return route.fulfill({ json: cloudProjectResponse(requestedProject) })
  })
  return {
    user,
    reads,
    deletions,
    project,
    projects,
    uploads,
    creates,
    downloads,
    downloadRequests,
  }
}
