import type { AuthService } from '../auth/contract.ts'

export interface CloudProject {
  readonly id: string
  readonly name: string
  readonly description: string
}

export interface CloudLibrary extends CloudProject {
  readonly organization: boolean
}

export interface CursorPage<T> {
  readonly items: readonly T[]
  readonly next?: string
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Zoo returned an invalid list.')
  return value as Record<string, unknown>
}

function entry(item: Record<string, unknown>, nameField: 'name' | 'title'): CloudProject {
  const name = item[nameField]
  if (typeof item.id !== 'string' || typeof name !== 'string') throw new Error('Zoo returned an invalid list item.')
  return { id: item.id, name, description: typeof item.description === 'string' ? item.description : '' }
}

async function list<T>(
  auth: AuthService, endpoint: string, readItem: (value: Record<string, unknown>) => T,
  cursor: string | undefined, signal: AbortSignal,
): Promise<CursorPage<T>> {
  const params = new URLSearchParams({ limit: '20' })
  if (cursor) params.set('page_token', cursor)
  const response = await auth.request('zoo', `${endpoint}?${params}`, signal)
  if (response.status === 401) throw new Error('Your Zoo session expired. Sign out and sign in again.')
  if (response.status === 403) throw new Error('Your Zoo account does not have access to this list.')
  if (!response.ok) throw new Error('Could not load from Zoo. Try again.')
  const data = record(await response.json())
  if (!Array.isArray(data.items)) throw new Error('Zoo returned an invalid list.')
  return {
    items: data.items.map((item) => readItem(record(item))),
    next: typeof data.next_page === 'string' && data.next_page ? data.next_page : undefined,
  }
}

export function listLibraries(auth: AuthService, cursor: string | undefined, signal: AbortSignal) {
  return list(auth, '/user/project-libraries', (item): CloudLibrary => ({
    ...entry(item, 'name'), organization: typeof item.org_id === 'string',
  }), cursor, signal)
}

export function listProjects(auth: AuthService, library: CloudLibrary, cursor: string | undefined, signal: AbortSignal) {
  return list(auth, `/user/project-libraries/${encodeURIComponent(library.id)}/projects`, (item) => entry(item, 'title'), cursor, signal)
}
