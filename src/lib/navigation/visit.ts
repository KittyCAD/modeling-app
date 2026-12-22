import * as Schema from 'effect/Schema'
import { getOrUndefined } from 'effect/Option'
import { type Location, createPath } from 'react-router-dom'
import { PATHS } from '@src/lib/routePaths'
import { shellAddress } from '@src/lib/navigation/selection'
import { persistentQuery } from '@src/lib/navigation/launch'
import {
  readSettingsSection,
  settingsVisit,
} from '@src/lib/settings/navigation'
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
  settings: Schema.optional(
    Schema.Struct({
      tab: Schema.optional(
        Schema.Literal('user', 'project', 'keybindings', 'plugins')
      ),
      target: optionalText,
      fromApp: Schema.Boolean,
    })
  ),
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

function destination(base: string, params: URLSearchParams): Visit['target'] {
  if (base === PATHS.HOME || base === PATHS.INDEX)
    return { kind: 'global', job: take(params, 'job') }
  const match = /^\/(library|project|local)\/([^/]+)$/.exec(base)
  if (match) {
    const id = match[2]
    if (match[1] === 'library') return { kind: 'library', id }
    return {
      kind: match[1] === 'local' ? 'local' : 'project',
      id,
      version: take(params, 'version'),
      file: take(params, 'file'),
      projectOnly: take(params, 'scope') === 'project',
    }
  }
  return { kind: 'other', path: base }
}

export function visitFor(entry: Location): Visit {
  const { dialog, base } = shellAddress(entry.pathname)
  const params = persistentQuery(entry.search)
  const settings =
    dialog === PATHS.SETTINGS
      ? {
          ...readSettingsSection(entry),
          fromApp: settingsVisit(entry.state)?.fromApp ?? false,
        }
      : undefined
  if (dialog) params.delete('tab')
  const workspace = take(params, 'workspace')
  return {
    zoo: 1,
    key: entry.key,
    target: destination(dialog ? base : entry.pathname, params),
    workspace,
    tabId: workspaceTabId(entry.state, entry.key),
    designDraft: entry.state?.designDraft === true,
    settings,
    query: [...params],
    hash: dialog ? '' : entry.hash,
  }
}

function address(visit: Visit, internal: boolean): Address {
  const { target, settings } = visit
  const query = new URLSearchParams()
  let pathname: string
  switch (target.kind) {
    case 'global':
      pathname = internal || settings ? PATHS.HOME : PATHS.INDEX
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
  if (internal && visit.workspace) query.set('workspace', visit.workspace)
  if (settings) {
    pathname += PATHS.SETTINGS
    if (settings.tab) query.set('tab', settings.tab)
  }
  return {
    pathname,
    search: query.size ? '?' + query.toString() : '',
    hash: settings?.target
      ? '#' + encodeURIComponent(settings.target)
      : visit.hash,
  }
}

export function publicPath(visit: Visit) {
  return createPath(address(visit, false))
}

export function restoreVisit(state: unknown): Location | undefined {
  const visit = getOrUndefined(decode(state))
  if (!visit) return
  const location: Location = {
    ...address(visit, true),
    key: visit.key,
    state: {
      workspaceTabId: visit.tabId,
      designDraft: visit.designDraft,
      ...(visit.settings && {
        settings: {
          section: { tab: visit.settings.tab, target: visit.settings.target },
          fromApp: visit.settings.fromApp,
        },
      }),
    },
  }
  // A forged or old entry must never turn history traversal into command dispatch.
  if (persistentQuery(location.search).toString() !== location.search.slice(1))
    return
  return location
}

export function initialEntry(input: Address, state: unknown): Location {
  const restored = restoreVisit(state)
  if (restored && publicPath(visitFor(restored)) === createPath(input))
    return restored
  return {
    hash: input.hash,
    search: input.search,
    pathname: input.pathname === '/' ? PATHS.HOME : input.pathname,
    state: null,
    key: crypto.randomUUID(),
  }
}
