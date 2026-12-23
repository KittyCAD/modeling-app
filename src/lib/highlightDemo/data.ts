import { project } from './sample.json'
import JSZip from 'jszip'

const request = window.fetch.bind(window)
const empty = { items: [], next_page: null }
window.fetch = async (input, init) => {
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    location.href
  )
  if (url.hostname !== 'api.dev.zoo.dev') return request(input, init)
  const path = url.pathname
  const method =
    init?.method ?? (input instanceof Request ? input.method : 'GET')
  if (path === '/user/events') return new Response(null, { status: 204 })
  if (path === '/user/projects' && method === 'GET')
    return Response.json({ ...empty, items: [project] })
  if (path.startsWith('/user/projects/' + project.id) && method === 'GET') {
    if (path.endsWith('/thumbnail'))
      return request('/kcl-samples/screenshots/flange.png')
    if (path.endsWith('/download')) {
      const response = await request('/highlights-demo.zip')
      const ids = url.searchParams.get('file_ids')?.split(',')
      if (!ids) return response
      const archive = await JSZip.loadAsync(await response.arrayBuffer())
      for (const file of project.files)
        if (!ids.includes(file.id)) archive.remove(file.relative_path)
      return new Response(await archive.generateAsync({ type: 'blob' }), {
        headers: { 'Content-Type': 'application/zip' },
      })
    }
    return Response.json(
      path.includes('/versions/')
        ? { ...project, id: project.revision }
        : project
    )
  }
  if (
    path.startsWith('/user/projects') ||
    (path.includes('/factory/') && method !== 'GET')
  )
    return Response.json(
      { message: 'This local preview does not save to Zoo.' },
      { status: 403 }
    )
  if (
    path === '/user/project-libraries' ||
    path === '/ml/conversations' ||
    path.includes('/announcements') ||
    path.endsWith('/factory/jobs')
  )
    return Response.json(empty)
  return request(input, init)
}
