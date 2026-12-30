import { registerPluginFeedback } from '@src/lib/personalPlugins/feedback'
import {
  checkSource,
  currentFindings,
  rules,
  type Rule,
  type Finding,
} from '@src/lib/personalPlugins/quality'
import { publishPackage } from '@src/lib/personalPlugins/languagePackages'
import { useEffect, useState } from 'react'
import { signal } from '@preact/signals-core'
import fsZds from '@src/lib/fs-zds'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import type { Editor } from '@src/lib/editors/registry/contract'
import type {
  ProjectSessionService,
  OpenProjectSession,
  ProjectSourcesService,
} from '@src/lib/projectSession/next/contract'
import { isDesktop } from '@src/lib/isDesktop'
import {
  editorEntry,
  capturePackage,
} from '@src/lib/personalPlugins/packageSources'
import {
  start as startPreview,
  Preview as RuntimePreview,
  type Report,
  type Observations,
} from '@src/lib/personalPlugins/preview/desktop'
import styles from './PackageBuilder.module.css'

const Preview = isDesktop() ? RuntimePreview : undefined
// Remember discovered membership only for the lifetime of this project opening.
const sessions = new WeakMap<
  OpenProjectSession,
  Map<string, ReturnType<typeof createSession>>
>()
export function packageEntry(
  opening: OpenProjectSession | null | undefined,
  src: string,
  contents?: string
) {
  if (!Preview) return
  if (contents !== undefined && editorEntry(src, contents)) return src
  if (!opening || /\.zds\.ts$/i.test(src)) return
  const packages = sessions.get(opening)
  if (!packages) return
  return [...packages.values()]
    .reverse()
    .find((session) => session.info.value.members.includes(src))?.entry
}

export function packagePreviews(lifetime: AbortSignal) {
  return (opening: OpenProjectSession, path: string) => {
    let packages = sessions.get(opening)
    if (!packages) {
      packages = new Map()
      sessions.set(opening, packages)
      AbortSignal.any([opening.signal, lifetime]).addEventListener(
        'abort',
        () => {
          packages?.forEach((session) => {
            session.stop()
            publishPackage(opening.signal, session.entry)
          })
          packages?.clear()
        },
        { once: true }
      )
    }

    let session = packages.get(path)
    if (!session) {
      session = createSession(opening, lifetime, path)
    }
    packages.delete(path)
    packages.set(path, session)
    return session
  }
}
function createSession(
  opening: OpenProjectSession,
  lifetime: AbortSignal,
  entry: string
) {
  const analysis = signal<{
    revision: unknown
    findings: (Finding & { path: string; text: string })[]
  }>()
  const info = signal<{ name: string; members: string[]; error?: string }>({
    name: fsZds.basename(entry),
    members: [entry],
  })
  async function capture(
    inputs: ProjectSourcesService,
    src: string,
    contents: string,
    paths: string[],
    signal: AbortSignal
  ) {
    const revision = inputs.revision.peek()
    const result = await capturePackage(
      inputs,
      entry,
      { src, contents },
      paths,
      signal
    ).catch(() => Error('Unable to read plugin files.'))
    if (
      !signal.aborted &&
      !lifetime.aborted &&
      !opening.signal.aborted &&
      revision === inputs.revision.peek()
    ) {
      if (result instanceof Error) analysis.value = undefined
      else {
        const files = {
          ...result.sources.controller.files,
          ...result.sources.view.files,
        }
        analysis.value = {
          revision,
          findings: Object.entries(files).flatMap(([file, text]) =>
            checkSource(file, text).map((item) => ({
              ...item,
              path: fsZds.join(fsZds.dirname(entry), file),
              text,
            }))
          ),
        }
      }
      publishPackage(
        opening.signal,
        entry,
        result instanceof Error ? undefined : result.sources
      )
      if (result instanceof Error)
        info.value = { ...info.peek(), error: result.message }
      else info.value = { name: result.name, members: result.members }
    }
    return result
  }
  const status = signal<{ revision: unknown; result?: Report }>()
  let attempt: AbortController | undefined
  function stop() {
    attempt?.abort()
    status.value = undefined
  }
  async function start(
    inputs: ProjectSourcesService,
    src: string,
    contents: string,
    paths: string[]
  ) {
    stop()
    attempt = new AbortController()
    const token = AbortSignal.any([attempt.signal, opening.signal, lifetime])
    if (token.aborted) return
    const revision = inputs.revision.peek()
    status.value = { revision }
    const report = (result: Report) => {
      if (!token.aborted) status.value = { revision, result }
    }
    try {
      const files = await capture(inputs, src, contents, paths, token)
      if (files instanceof Error) return report({ error: files.message })
      if (token.aborted) return
      const release = startPreview(files.sources, report)
      token.addEventListener('abort', release, { once: true })
    } catch (e) {
      report({
        error: e instanceof Error ? e.message : 'Unable to read plugin files.',
      })
    }
  }
  return { entry, info, capture, status, start, stop, analysis }
}

function GeneratedApi({
  names,
  fields,
}: {
  names: string[]
  fields: string[]
}) {
  return (
    <section className={styles.api} aria-label="Generated API">
      <div className={styles.binding}>
        <code>useController()</code>
        <span className="text-2">
          from <code>./controller.generated</code>
        </span>
      </div>
      {(
        [
          ['Actions', 'actions', names],
          ['State', 'state', fields],
        ] as const
      ).map(([label, prefix, keys]) => (
        <div className={styles.group} key={prefix}>
          <span className="text-2">{label}</span>
          <div className={styles.keys}>
            {keys.length
              ? keys.map((name) => (
                  <code key={name}>
                    {prefix}.{name}
                  </code>
                ))
              : 'None'}
          </div>
        </div>
      ))}
    </section>
  )
}

export function PackageBuilder({
  editor,
  src,
  session,
  inputs,
  owner,
  open,
}: {
  editor: Editor
  src: string
  session: ReturnType<typeof createSession>
  inputs: ProjectSourcesService
  owner: ProjectSessionService
  open: (path: string) => void
}) {
  useSignals()
  const build = session.status.value
  const result = build?.result
  const loading = !!build && !result
  const [panel, select] = useState<'files' | 'api' | 'checks'>()
  const [observed, setObserved] = useState<Observations>()
  const revision = inputs.revision.value
  const { members, name, error: discoveryError } = session.info.value

  useEffect(() => {
    const pending = new AbortController()
    const timer = setTimeout(
      () =>
        void session.capture(
          inputs,
          src,
          editor.contents.peek(),
          owner.listFiles().map((file) => file.path),
          pending.signal
        ),
      150
    )
    return () => {
      clearTimeout(timer)
      pending.abort()
    }
  }, [session, inputs, src, editor, revision, owner])
  const error = result && 'error' in result ? result.error : discoveryError
  const api = result && 'names' in result ? result : undefined
  const stale = build && build.revision !== revision
  const sourceIssues = currentFindings(revision, session.analysis.value)
  const live: Rule[] = stale
    ? []
    : result && 'error' in result
      ? ['runtime/failed']
      : api
        ? [
            ...(api.slow ? ['runtime/slow' as const] : []),
            ...(observed?.tree === api.tree && observed
              ? observed.findings
              : []),
          ]
        : []
  const [shared, setShared] = useState<{
    revision: unknown
    result: Report
    rules: Rule[]
  }>()
  const include =
    !!shared &&
    shared.revision === revision &&
    shared.result === result &&
    shared.rules.join() === live.join()
  useEffect(
    () =>
      registerPluginFeedback(editor, () => {
        if (
          !include ||
          inputs.revision.peek() !== revision ||
          session.status.peek()?.result !== shared.result
        )
          return []
        return shared.rules
      }),
    [editor, include, inputs, revision, session, shared]
  )
  function stop() {
    session.stop()
    select(undefined)
  }
  return (
    <section className={styles.root} aria-label="Package preview">
      <div className={styles.tools}>
        <div className={styles.identity}>
          <strong>{name}</strong>
          <span role="status" className="text-2">
            {loading
              ? 'Building…'
              : error
                ? 'Build failed'
                : stale
                  ? 'Source changed'
                  : api
                    ? 'Preview running'
                    : 'Ready to build'}
          </span>
        </div>
        {(build || loading) && (
          <ActionButton
            Element="button"
            size="sm"
            variant="ghost"
            onClick={stop}
          >
            Stop
          </ActionButton>
        )}
        <ActionButton
          Element="button"
          size="sm"
          variant="accent"
          disabled={loading}
          onClick={() =>
            void session.start(
              inputs,
              src,
              editor.contents.peek(),
              owner.listFiles().map((file) => file.path)
            )
          }
        >
          {api ? 'Rebuild' : 'Build preview'}
        </ActionButton>
      </div>
      <div className={styles.tools}>
        <ActionButton
          Element="button"
          size="sm"
          variant={panel === 'files' ? 'secondary' : 'ghost'}
          aria-expanded={panel === 'files'}
          onClick={() => select(panel === 'files' ? undefined : 'files')}
        >
          Files ({members.length})
        </ActionButton>
        {api && (
          <ActionButton
            Element="button"
            size="sm"
            variant={panel === 'api' ? 'secondary' : 'ghost'}
            aria-expanded={panel === 'api'}
            onClick={() => select(panel === 'api' ? undefined : 'api')}
          >
            Generated API
          </ActionButton>
        )}
        <ActionButton
          Element="button"
          size="sm"
          variant={panel === 'checks' ? 'secondary' : 'ghost'}
          aria-expanded={panel === 'checks'}
          onClick={() => select(panel === 'checks' ? undefined : 'checks')}
        >
          Checks ({sourceIssues.length + live.length})
        </ActionButton>
      </div>
      {panel === 'checks' && (
        <section className={styles.api} aria-label="Plugin checks">
          {sourceIssues.map(({ path, rule, from, to, text, fix }) => (
            <div key={path + from + to}>
              <ActionButton
                Element="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (path !== src) return open(path)
                  editor.dispatch({
                    selection: { anchor: from, head: to },
                    scrollIntoView: true,
                  })
                }}
              >
                {fsZds.basename(path)} ·{' '}
                {text.slice(0, from).split('\n').length}
              </ActionButton>
              <p>{rules[rule]}</p>
              {fix && path === src && !editor.state.readOnly && (
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (
                      editor.contents.peek() !== text ||
                      editor.state.readOnly
                    )
                      return
                    editor.dispatch({
                      changes: {
                        from: fix.from,
                        to: fix.to,
                        insert: fix.insert,
                      },
                      userEvent: 'input.fix',
                    })
                  }}
                >
                  {fix.title}
                </ActionButton>
              )}
            </div>
          ))}
          {live.map((rule) => (
            <p key={rule}>{rules[rule]}</p>
          ))}
          {live.length > 0 && result && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={include}
                onChange={(event) =>
                  setShared(
                    event.target.checked
                      ? { revision, result, rules: live }
                      : undefined
                  )
                }
              />
              Include these preview checks in ZooKeeper prompts for this file
            </label>
          )}
          {!live.length && !sourceIssues.length && (
            <p className="text-2">
              {stale
                ? 'Rebuild to check the updated preview.'
                : api
                  ? 'No issues found in the rendered controls.'
                  : 'Build a preview to check the rendered controls.'}
            </p>
          )}
        </section>
      )}
      {panel === 'files' && (
        <div className={styles.files}>
          {members.map((path) => (
            <ActionButton
              key={path}
              Element="button"
              size="sm"
              variant={path === src ? 'secondary' : 'ghost'}
              onClick={() => open(path)}
            >
              {fsZds.basename(path)}
            </ActionButton>
          ))}
        </div>
      )}
      {panel === 'api' && api && <GeneratedApi {...api} />}
      {error ? (
        <p role="alert" className="p-3 text-sm text-destroy-80">
          {error}
        </p>
      ) : api && Preview ? (
        <Preview tree={api.tree} onChecks={setObserved} />
      ) : loading ? null : (
        <div className={styles.empty}>
          <strong>Preview this plugin</strong>
          <p className="text-2">
            Build the controller, view and their local imports. Rebuild to apply
            your edits.
          </p>
        </div>
      )}
    </section>
  )
}
