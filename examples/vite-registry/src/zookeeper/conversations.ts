import { parse } from 'smol-toml'
import type { AuthService } from '../auth/contract.ts'
import type { FileOperations, FolderResource } from '../file-system/contract.ts'

export function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export interface Conversation {
  readonly id: string
  readonly prompt: string
}

export async function listConversations(auth: AuthService, signal: AbortSignal, cursor?: string) {
  const params = new URLSearchParams({ limit: '30', sort_by: 'created_at_descending' })
  if (cursor) params.set('page_token', cursor)
  const response = await auth.request('zoo', `/ml/conversations?${params}`, signal)
  if (!response.ok) throw new Error('Could not load Zookeeper conversations.')
  const page = object(await response.json())
  if (!page || !Array.isArray(page.items)) throw new Error('Zoo returned an invalid conversation list.')
  const items: Conversation[] = page.items.flatMap((value: unknown) => {
    const row = object(value)
    if (!row || typeof row.id !== 'string' || !row.id) return []
    return [{
      id: row.id, prompt: typeof row.first_prompt === 'string' ? row.first_prompt : '',
    }]
  })
  const next = typeof page.next_page === 'string' && page.next_page !== cursor ? page.next_page || undefined : undefined
  return { items, next }
}

export function projectConversationIds(contents: string, environment: string): readonly string[] {
  const settings = object(parse(contents).zookeeper)
  const ids = settings && object(settings[environment])?.conversation_ids
  if (ids === undefined) return []
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))) {
    throw new Error('Invalid Zookeeper conversation IDs in project.toml.')
  }
  return [...new Set<string>(ids)]
}

export async function readProjectConversations(
  folder: FolderResource, fs: FileOperations, environment: string, signal: AbortSignal,
) {
  let path = folder.projectTomlPath
  if (!path) {
    const manifest = (await fs.list(folder, [], signal))
      .find(({ kind, name }) => kind === 'file' && name.toLowerCase() === 'project.toml')
    if (!manifest) return []
    path = [manifest.name]
  }
  return projectConversationIds(await fs.readText(folder, path, signal), environment)
}
