import type { AuthService } from '../auth/contract.ts'
import { checkedPath, FileTooLarge } from '../file-system/contract.ts'
import type { Entry, FolderResource, ReadableFileSystem } from '../file-system/contract.ts'

interface RemoteFile {
  readonly id: string
  readonly path: string
  readonly size: number
}

function object(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error('Zoo returned invalid project metadata.')
}

async function request(auth: AuthService, path: string, signal: AbortSignal) {
  const response = await auth.request('zoo', path, signal)
  if (response.status === 401) throw new Error('Your Zoo session expired. Sign out and sign in again.')
  if (response.status === 403) throw new Error('Your Zoo account does not have access to this project.')
  if (!response.ok) throw new Error('Could not load this project from Zoo. Try again.')
  return response
}

function parseFiles(value: unknown): readonly RemoteFile[] {
  if (!Array.isArray(value)) throw new Error('Zoo returned an invalid project file list.')
  return value.map((raw) => {
    const { id, relative_path: path, byte_size: size } = object(raw)
    if (typeof id !== 'string' || typeof path !== 'string' || typeof size !== 'number'
      || !Number.isSafeInteger(size) || size < 0) throw new Error('Zoo returned invalid project file metadata.')
    checkedPath(path.split('/'))
    return { id, path, size }
  })
}

function mountProject(
  files: readonly RemoteFile[],
  download: (file: RemoteFile, maxBytes: number, signal: AbortSignal) => Promise<Uint8Array>,
): ReadableFileSystem {
  const entries = new Map<string, Map<string, Entry>>([['', new Map()]])
  const index = new Map<string, RemoteFile>()
  for (const file of files) {
    if (index.has(file.path)) throw new Error('Zoo returned duplicate project files.')
    index.set(file.path, file)
    const segments = file.path.split('/')
    let parent = ''
    for (const [offset, name] of segments.entries()) {
      const kind = offset === segments.length - 1 ? 'file' : 'folder'
      const siblings = entries.get(parent)!
      const existing = siblings.get(name)
      if (existing && existing.kind !== kind) throw new Error('Zoo returned conflicting project paths.')
      siblings.set(name, { name, kind })
      parent = parent ? `${parent}/${name}` : name
      if (kind === 'folder' && !entries.has(parent)) entries.set(parent, new Map())
    }
  }
  return {
    async list(path, signal) {
      signal.throwIfAborted()
      const children = entries.get(checkedPath(path).join('/'))
      if (!children) throw new Error('Folder is unavailable.')
      return [...children.values()].sort((left, right) =>
        left.kind.localeCompare(right.kind) || left.name.localeCompare(right.name))
    },
    async read(path, limit, signal) {
      signal.throwIfAborted()
      const file = index.get(checkedPath(path).join('/'))
      if (!file) throw new Error('File is unavailable.')
      if (file.size > limit) throw new FileTooLarge()
      return download(file, limit, signal)
    },
  }
}

export async function openCloudProject(auth: AuthService, item: { readonly id: string; readonly name?: string }, signal: AbortSignal): Promise<FolderResource> {
  const endpoint = `/user/projects/${encodeURIComponent(item.id)}`
  const metadata = object(await (await request(auth, endpoint, signal)).json())
  if (typeof metadata.revision !== 'string' || !metadata.revision) throw new Error('Zoo returned a project without a version.')
  const version = `${endpoint}/versions/${encodeURIComponent(metadata.revision)}`
  const details = metadata.files === undefined ? object(await (await request(auth, version, signal)).json()) : metadata
  const files = parseFiles(details.files)
  const manifest = details.project_toml_path ?? metadata.project_toml_path
  const projectTomlPath = typeof manifest === 'string' && files.some(({ path }) => path === manifest)
    ? manifest.split('/') : undefined
  const fs = mountProject(files, async (file, maxBytes, readSignal) => {
    const params = new URLSearchParams({ format: 'zip', file_ids: file.id })
    const response = await request(auth, `${version}/download?${params}`, readSignal)
    const { readFileArchive } = await import('./file-archive.ts')
    return readFileArchive(response, file.path, maxBytes, readSignal)
  })
  return { id: `cloud-project:${item.id}`, kind: 'folder', origin: 'zoo-cloud', name: item.name ?? (typeof metadata.title === 'string' ? metadata.title : 'Zoo project'), path: [], fs, projectTomlPath }
}
