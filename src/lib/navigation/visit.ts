import * as Schema from 'effect/Schema'
import { getOrUndefined } from 'effect/Option'
import { type Entry, pathOf } from '@src/lib/navigation/entry'
import { PATHS, dialogs, activeDialog, readBookmark } from '@src/lib/routePaths'
import { shellAddress } from '@src/lib/navigation/selection'
import { persistentQuery } from '@src/lib/navigation/launch'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import { publishedFields } from '@src/lib/navigation/fields'
import { workspaceTabId } from '@src/lib/workspaces/tabs'
import type { Address } from '@src/lib/navigation/desktop'

const optionalText = Schema.optional(Schema.String)
const segment = Schema.String.pipe(Schema.pattern(/^[^/?#]+$/))
const target = Schema.Union(
  Schema.Struct({ kind: Schema.Literal('global'), job: optionalText }),
  Schema.Struct({ kind: Schema.Literal('library'), id: segment }),
  Schema.Struct({
    kind: Schema.Literal('local', 'project'),
    id: segment,
    version: optionalText,
    file: optionalText,
    projectOnly: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal('other'),
    path: Schema.String.pipe(Schema.pattern(/^\/(?![\/\\])[^?#]*$/)),
  })
)

/** Only durable selection crosses the browser boundary. Tab IDs are hints, never sessions or operations. */
const visitSchema = Schema.Struct({
  zoo: Schema.Literal(1),
  key: Schema.String,
  target,
  workspace: optionalText,
  tabId: optionalText,
  designDraft: Schema.Boolean,
  entryFields: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      value: Schema.String,
      history: optionalText,
    })
  ),
  fields: Schema.String,
  query: Schema.Array(Schema.Tuple(Schema.String, Schema.String)),
  hash: Schema.String,
})
export type Visit = typeof visitSchema.Type
const decode = Schema.decodeUnknownOption(visitSchema)

function take(params: URLSearchParams, key: string) {
  const value = params.get(key) ?? undefined
  params.delete(key)
  return value
}

function destination(
  { base, kind, id }: ReturnType<typeof shellAddress>,
  params: URLSearchParams
): Visit['target'] {
  if (base === PATHS.HOME || base === PATHS.INDEX)
    return { kind: 'global', job: take(params, 'job') }
  if (id && kind === 'library') return { kind, id }
  if (id && (kind === 'local' || kind === 'project')) {
    return {
      kind,
      id,
      version: take(params, 'version'),
      file: take(params, 'file'),
      projectOnly: take(params, 'scope') === 'project',
    }
  }
  return { kind: 'other', path: base }
}

export function visitFor(entry: Entry, owners: Persistence = []): Visit {
  const shell = shellAddress(entry.pathname)
  const params = persistentQuery(entry.search)
  for (const key of Object.values(dialogs)) params.delete(key)
  const entryFields: Visit['entryFields'][number][] = []
  for (const owner of owners) {
    if (owner.kind !== 'entry') continue
    params.delete(owner.key)
    const field = owner.publish(entry)
    if (!field) continue
    entryFields.push({ ...field, key: owner.key })
  }
  const workspace = take(params, 'workspace')
  return {
    zoo: 1,
    key: entry.key,
    target: destination(shell, params),
    workspace,
    tabId: workspaceTabId(entry.state, entry.key),
    designDraft: entry.state?.designDraft === true,
    entryFields,
    fields: publishedFields(owners),
    query: [...params],
    hash: activeDialog(entry.search) && !entryFields.length ? '' : entry.hash,
  }
}

function address(visit: Visit, internal: boolean): Address {
  const { target } = visit
  const query = new URLSearchParams()
  let pathname: string
  switch (target.kind) {
    case 'global':
      pathname = internal ? PATHS.HOME : PATHS.INDEX
      if (target.job !== undefined) query.set('job', target.job)
      break
    case 'project':
    case 'local':
      pathname = '/' + target.kind + '/' + target.id
      if (target.version !== undefined) query.set('version', target.version)
      if (target.file !== undefined) query.set('file', target.file)
      if (target.projectOnly) query.set('scope', 'project')
      break
    case 'library':
      pathname = PATHS.LIBRARY + '/' + target.id
      break
    case 'other':
      pathname = target.path
      break
  }
  for (const [key, value] of visit.query) query.append(key, value)
  if (!internal)
    for (const [key, value] of new URLSearchParams(visit.fields)) {
      if (key.startsWith('ui.')) query.append(key, value)
    }
  if (internal && visit.workspace) query.set('workspace', visit.workspace)
  for (const { key, value } of visit.entryFields) query.set(key, value)
  return {
    pathname,
    search: query.size ? '?' + query.toString() : '',
    hash: visit.hash,
  }
}

export function publicPath(visit: Visit) {
  return pathOf(address(visit, false))
}

export function readVisit(state: unknown, owners: Persistence) {
  const visit = getOrUndefined(decode(state))
  if (!visit) return
  const entryFields = visit.entryFields.filter(({ key }) =>
    owners.some((owner) => owner.kind === 'entry' && owner.key === key)
  )
  const entry: Entry = {
    ...address({ ...visit, entryFields }, true),
    key: visit.key,
    state: { workspaceTabId: visit.tabId, designDraft: visit.designDraft },
  }
  for (const owner of owners) {
    if (owner.kind !== 'entry') continue
    const field = entryFields.find(({ key }) => owner.key === key)
    if (field)
      entry.state = { ...entry.state, ...owner.restore(entry, field.history) }
  }
  // A forged or old entry must never turn history traversal into command dispatch.
  if (persistentQuery(entry.search).toString() !== entry.search.slice(1)) return
  return { entry, visit }
}

export function restoreVisit(state: unknown, owners: Persistence = []) {
  return readVisit(state, owners)?.entry
}

export function initialEntry(
  input: Address,
  state: unknown,
  owners: Persistence = []
): Entry {
  const restored = readVisit(state, owners)
  if (restored && publicPath(restored.visit) === pathOf(input))
    return restored.entry
  const bookmark = readBookmark(input)
  const entry: Entry = {
    search: bookmark.search,
    hash: bookmark.hash,
    pathname: bookmark.pathname === '/' ? PATHS.HOME : bookmark.pathname,
    state: null,
    key: crypto.randomUUID(),
  }
  const query = new URLSearchParams(entry.search)
  for (const owner of owners) {
    if (owner.kind !== 'entry' || query.getAll(owner.key).length !== 1) continue
    entry.state = { ...entry.state, ...owner.restore(entry) }
  }
  return entry
}
