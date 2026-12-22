import * as Schema from 'effect/Schema'
import { getOrUndefined } from 'effect/Option'
import { type Entry, pathOf } from '@src/lib/navigation/entry'
import { PATHS } from '@src/lib/routePaths'
import { shellAddress } from '@src/lib/navigation/selection'
import { persistentQuery } from '@src/lib/navigation/launch'
import type {
  Persistence,
  UrlDialog,
} from '@src/lib/navigation/registry/persistence'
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
  dialog: Schema.optional(
    Schema.Struct({
      path: Schema.String.pipe(Schema.pattern(/^\/[a-z][a-z0-9-]*$/)),
      tab: optionalText,
      target: optionalText,
      fromApp: Schema.Boolean,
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

function dialogOwner(owners: Persistence, path: string | undefined) {
  return owners.find(
    (item): item is UrlDialog => item.kind === 'dialog' && item.path === path
  )
}

export function visitFor(entry: Entry, owners: Persistence = []): Visit {
  const shell = shellAddress(entry.pathname)
  const { dialog } = shell
  const params = persistentQuery(entry.search)
  const owner = dialogOwner(owners, dialog)
  if (dialog) params.delete('tab')
  const workspace = take(params, 'workspace')
  return {
    zoo: 1,
    key: entry.key,
    target: destination(shell, params),
    workspace,
    tabId: workspaceTabId(entry.state, entry.key),
    designDraft: entry.state?.designDraft === true,
    dialog: owner && { path: owner.path, ...owner.publish(entry) },
    fields: publishedFields(owners),
    query: [...params],
    hash: dialog ? '' : entry.hash,
  }
}

function address(visit: Visit, internal: boolean): Address {
  const { target, dialog } = visit
  const query = new URLSearchParams()
  let pathname: string
  switch (target.kind) {
    case 'global':
      pathname = internal || dialog ? PATHS.HOME : PATHS.INDEX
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
  if (dialog) {
    pathname += dialog.path
    if (dialog.tab) query.set('tab', dialog.tab)
  }
  return {
    pathname,
    search: query.size ? '?' + query.toString() : '',
    hash: dialog?.target ? '#' + encodeURIComponent(dialog.target) : visit.hash,
  }
}

export function publicPath(visit: Visit) {
  return pathOf(address(visit, false))
}

export function readVisit(state: unknown, owners: Persistence) {
  const visit = getOrUndefined(decode(state))
  if (!visit) return
  const owner = dialogOwner(owners, visit.dialog?.path)
  const dialogState = visit.dialog && owner?.restore(visit.dialog)
  const current =
    visit.dialog && !dialogState ? { ...visit, dialog: undefined } : visit
  const entry: Entry = {
    ...address(current, true),
    key: visit.key,
    state: {
      workspaceTabId: visit.tabId,
      designDraft: visit.designDraft,
      ...dialogState,
    },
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
  return {
    hash: input.hash,
    search: input.search,
    pathname:
      input.pathname === '/'
        ? PATHS.HOME
        : input.pathname === PATHS.SETTINGS
          ? PATHS.HOME + PATHS.SETTINGS
          : input.pathname,
    state: null,
    key: crypto.randomUUID(),
  }
}
