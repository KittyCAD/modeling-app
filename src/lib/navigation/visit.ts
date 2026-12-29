import { publicCallback } from '@src/lib/navigation/signIn'
import type { LaunchInstructions } from '@src/lib/navigation/registry/launch'
import * as Schema from 'effect/Schema'
import { getOrUndefined } from 'effect/Option'
import { type Entry, pathOf } from '@src/lib/navigation/entry'
import {
  PATHS,
  dialogs,
  activeDialog,
  readBookmark,
} from '@src/lib/navigation/paths'
import { persistentQuery } from '@src/lib/navigation/launch'
import type { Persistence } from '@src/lib/navigation/registry/persistence'
import { publishedFields } from '@src/lib/navigation/fields'
import { workspaceTabId } from '@src/lib/workspaces/tabs'
import type { Address } from '@src/lib/navigation/desktop'

const optionalText = Schema.optional(Schema.String)
/** Only durable selection crosses the browser boundary. Tab IDs are hints, never sessions or operations. */
const visitSchema = Schema.Struct({
  zoo: Schema.Literal(1),
  key: Schema.String,
  position: Schema.optional(Schema.Int),
  pathname: Schema.String.pipe(Schema.pattern(/^\/(?![\/\\])[^?#]*$/)),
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

export function visitFor(
  entry: Entry,
  owners: Persistence = [],
  publish = (path: string) => path,
  launches: LaunchInstructions = []
): Visit {
  const params = persistentQuery(entry.search, launches, owners)
  const callback = params.get('callbackUrl')
  if (entry.pathname === PATHS.SIGN_IN && callback) {
    params.set(
      'callbackUrl',
      publicCallback(callback, launches, owners).callback
    )
  }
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
    pathname: publish(entry.pathname),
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
  const { pathname } = visit
  const query = new URLSearchParams()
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

export function readVisit(
  state: unknown,
  owners: Persistence,
  launches: LaunchInstructions
) {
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
  if (
    persistentQuery(entry.search, launches, owners).toString() !==
    entry.search.slice(1)
  )
    return
  return { entry, visit }
}

export function restoreVisit(state: unknown, owners: Persistence = []) {
  return readVisit(state, owners, [])?.entry
}

export function initialEntry(
  input: Address,
  state: unknown,
  owners: Persistence = [],
  launches: LaunchInstructions = []
): Entry {
  const restored = readVisit(state, owners, launches)
  if (restored && publicPath(restored.visit) === pathOf(input))
    return restored.entry
  const bookmark = readBookmark({
    pathname: input.pathname,
    search: input.search,
    hash: input.hash,
  })
  const entry: Entry = {
    search: bookmark.search,
    hash: bookmark.hash,
    pathname: bookmark.pathname,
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
