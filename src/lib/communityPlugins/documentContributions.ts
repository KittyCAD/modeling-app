import { isolateHistory } from '@codemirror/commands'
import { signal } from '@preact/signals-core'
import { createElement, type ComponentProps } from 'react'
import type {
  CustomViewState,
  DocumentSnapshot,
  DocumentViewContent,
} from '@zoo/zds-plugin'
import type { CommunityContributionAdapter } from '@src/lib/communityPlugins/contributions'
import { CommunityDocumentView } from '@src/lib/communityPlugins/CommunityDocumentView'
import {
  readCustomView,
  readCustomViewAction,
} from '@src/lib/communityPlugins/customView'
import {
  editorViewsFacet,
  type Editor,
} from '@src/lib/editors/registry/contract'
import { defineEditorView } from '@src/lib/editors/views'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
  type Executor,
  type ExecutorCapability,
  type ExecutorsService,
} from '@src/lib/executors/registry/contract'
import type { ProjectSessionService } from '@src/lib/projectSession/next/contract'
import { ProjectMarkdownFiles } from '@src/lib/markdown/ProjectMarkdownFiles'
import type { SlideShortcutFocus } from '@src/lib/markdownSlides/shortcuts'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'
import { contribute } from 'plankton'

const validId = /^[a-z][a-z0-9-]{0,63}$/

function definition(
  value: unknown
): (Record<string, unknown> & { id: string; matches: `.${string}` }) | Error {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !validId.test(value.id) ||
    typeof value.matches !== 'string' ||
    !/^\.[a-z0-9][a-z0-9-]{0,31}$/.test(value.matches)
  )
    return new Error(
      'Expected a short contribution ID and a file extension such as .md'
    )
  return { ...value, id: value.id, matches: value.matches as `.${string}` }
}

function declarations(
  contributions: readonly { kind: string; definition: unknown }[],
  kind: string,
  id: string
) {
  return contributions.filter(
    (item) =>
      item.kind === kind &&
      isRecord(item.definition) &&
      item.definition.id === id
  )
}

function callback(value: unknown, hasCallback: (id: number) => boolean) {
  return isRecord(value) &&
    typeof value.callback === 'number' &&
    hasCallback(value.callback)
    ? value.callback
    : new Error('Expected a registered callback')
}

function viewContent(
  value: unknown,
  document: DocumentSnapshot
): DocumentViewContent | Error {
  if (!isRecord(value) || !isArray(value.pages) || value.pages.length > 128)
    return new Error('Expected up to 128 pages from the editor view')
  const pages: DocumentViewContent['pages'][number][] = []
  for (const page of value.pages) {
    if (!isRecord(page) || !isArray(page.blocks) || page.blocks.length > 128)
      return new Error('Expected up to 128 blocks on each page')
    const blocks: DocumentViewContent['pages'][number]['blocks'][number][] = []
    let previousMarkdownEnd = 0
    for (const block of page.blocks) {
      if (isRecord(block) && block.kind === 'markdown') {
        const { from, to } = block
        if (
          typeof from !== 'number' ||
          typeof to !== 'number' ||
          !Number.isSafeInteger(from) ||
          !Number.isSafeInteger(to) ||
          from < previousMarkdownEnd ||
          to < from ||
          to > document.text.length
        )
          return new Error(
            'Expected ordered, nonoverlapping Markdown ranges in the current document'
          )
        previousMarkdownEnd = to
        blocks.push({ kind: 'markdown', from, to })
        continue
      }
      if (
        !isRecord(block) ||
        (block.kind !== 'heading' &&
          block.kind !== 'text' &&
          block.kind !== 'code') ||
        typeof block.text !== 'string'
      )
        return new Error(
          'Expected a heading, text, or code block with plain text'
        )
      blocks.push({ kind: block.kind, text: block.text })
    }
    pages.push({ blocks })
  }
  return { pages }
}

function documentChanges(value: unknown, document: DocumentSnapshot) {
  if (
    !isRecord(value) ||
    value.revision !== document.revision ||
    !isArray(value.changes) ||
    value.changes.length > 128
  )
    return new Error('Expected a patch for the current document revision')
  const changes: { from: number; to: number; insert: string }[] = []
  let previous = 0
  for (const change of value.changes) {
    if (
      !isRecord(change) ||
      typeof change.from !== 'number' ||
      typeof change.to !== 'number' ||
      !Number.isSafeInteger(change.from) ||
      !Number.isSafeInteger(change.to) ||
      change.from < previous ||
      change.to < change.from ||
      change.to > document.text.length ||
      typeof change.insert !== 'string'
    )
      return new Error(
        'Plugin edits must be ordered, nonoverlapping ranges within the document'
      )
    previous = change.to
    changes.push({ from: change.from, to: change.to, insert: change.insert })
  }
  return changes
}

interface DocumentRun {
  readonly document: DocumentSnapshot
  readonly raw: string
  readonly editor: Editor
  valid: () => boolean
}

export function createCommunityDocumentAdapters({
  capabilities,
  executors,
  projects,
  markdownFiles,
  slideShortcuts,
}: {
  capabilities: () => readonly ExecutorCapability[]
  executors: () => ExecutorsService
  projects: () => ProjectSessionService | undefined
  markdownFiles: ComponentProps<typeof ProjectMarkdownFiles>['services']
  slideShortcuts?: SlideShortcutFocus
}): readonly CommunityContributionAdapter[] {
  let nextSnapshot = 0
  const runners = new WeakMap<
    ExecutorCapability,
    (executor: Executor, run: DocumentRun) => Promise<unknown>
  >()
  return [
    {
      kind: 'executor',
      requiredPermissions: ['document.read'],
      prepare(
        value,
        { namespace, invokeData, invokeDataAsync, hasCallback, contributions }
      ) {
        const item = definition(value)
        if (isErr(item)) return item
        if (declarations(contributions, 'executor', item.id).length !== 1)
          return new Error('Expected a unique executor ID in this plugin')
        const run = callback(item.run, hasCallback)
        if (isErr(run)) return run
        // A registered executor is visible to the host like any other executor,
        // but only a user action in the paired view can supply a one-shot run.
        const requests = new WeakMap<
          Executor,
          { ticket: symbol; run: DocumentRun }
        >()
        const capability = defineExecutorCapability({
          id: `${namespace}.executor.${item.id}`,
          matches: item.matches,
          execute: async (contents, context) => {
            const request = requests.get(context.executor)
            requests.delete(context.executor)
            if (
              !request ||
              context.editor !== request.run.editor ||
              context.signal.aborted ||
              contents !== request.run.raw ||
              !request.run.valid()
            )
              return new Error(
                'Run this executor from its authorized document view'
              )
            const reply = await (invokeDataAsync ?? invokeData)(run, {
              ...request.run.document,
            })
            return isErr(reply)
              ? reply
              : { value: reply.value, ticket: request.ticket }
          },
        })
        runners.set(capability, async (executor, authorized) => {
          if (!executor.input(capability).peek())
            return new Error(
              'The selected executor does not match this document'
            )
          const request = { ticket: Symbol(), run: authorized }
          requests.set(executor, request)
          try {
            await executor.run(capability)
            const result = executor.result(capability).peek()
            if (!authorized.valid())
              return new Error('The document changed during execution')
            if (result.error) return result.error
            if (result.stale || result.data?.ticket !== request.ticket)
              return new Error('The requested execution did not complete')
            return result.data.value
          } finally {
            if (requests.get(executor) === request) requests.delete(executor)
          }
        })
        return contribute(executorCapabilityFacet, () => capability)
      },
    },
    {
      kind: 'editorView',
      requiredPermissions: ['document.read'],
      prepare(
        value,
        {
          namespace,
          invokeData,
          invokeDataAsync,
          hasCallback,
          granted,
          contributions,
        }
      ) {
        const item = definition(value)
        if (isErr(item)) return item
        if (declarations(contributions, 'editorView', item.id).length !== 1)
          return new Error('Expected a unique editor view ID in this plugin')
        const title = item.title
        if (typeof title !== 'string' || !title.trim() || title.length > 120)
          return new Error('Editor views require a short title')
        const render = callback(item.render, hasCallback)
        if (isErr(render)) return render
        if (
          invokeDataAsync &&
          (item.customView !== undefined || item.edit !== undefined)
        )
          return new Error(
            'Rust views support rendered pages and direct inline editing.'
          )
        if (
          item.runAutomatically !== undefined &&
          typeof item.runAutomatically !== 'boolean'
        )
          return new Error('Expected runAutomatically to be true or false')
        const runAutomatically = item.runAutomatically === true
        if (item.presentation !== undefined && item.presentation !== 'slides')
          return new Error('Expected a supported document presentation mode')
        const slides = item.presentation === 'slides'
        if (
          item.inlineEditing !== undefined &&
          typeof item.inlineEditing !== 'boolean'
        )
          return new Error('Expected inlineEditing to be true or false')
        const inlineEditing = item.inlineEditing === true
        if (inlineEditing && !granted('document.write'))
          return new Error(
            'Permission denied for inline editor view edits: document.write'
          )
        let customView:
          | {
              documentTheme: boolean
              render: number
              onAction: number
            }
          | undefined
        if (item.customView !== undefined) {
          if (
            slides ||
            !isRecord(item.customView) ||
            (item.customView.documentTheme !== undefined &&
              typeof item.customView.documentTheme !== 'boolean')
          )
            return new Error(
              'Expected a custom view with optional document theme'
            )
          const component = callback(item.customView.render, hasCallback)
          if (isErr(component)) return component
          const onAction = callback(item.customView.onAction, hasCallback)
          if (isErr(onAction)) return onAction
          customView = {
            documentTheme: item.customView.documentTheme === true,
            render: component,
            onAction,
          }
        }
        if (runAutomatically && !granted('document.runAutomatically'))
          return new Error(
            'Permission denied for automatic editor view runs: document.runAutomatically'
          )
        let executorId: string | undefined
        if (item.executor !== undefined) {
          if (
            typeof item.executor !== 'string' ||
            declarations(contributions, 'executor', item.executor).length !== 1
          )
            return new Error(
              'Expected an executor contributed by the same plugin'
            )
          executorId = `${namespace}.executor.${item.executor}`
        }
        let edit: { title: string; callback: number } | undefined
        if (item.edit !== undefined) {
          if (!granted('document.write'))
            return new Error(
              'Permission denied for editor view edits: document.write'
            )
          if (
            !isRecord(item.edit) ||
            typeof item.edit.title !== 'string' ||
            !item.edit.title.trim() ||
            item.edit.title.length > 120
          )
            return new Error('Document edits require a short action title')
          const run = callback(item.edit.run, hasCallback)
          if (isErr(run)) return run
          edit = { title: item.edit.title, callback: run }
        }

        const view = defineEditorView(({ editor, onDispose }) => {
          const opening = projects()?.currentSession.peek()
          const revision = signal(0)
          let closed = false
          onDispose(
            editor.subscribe((update) => {
              if (update.docChanged) revision.value++
            })
          )
          onDispose(() => {
            closed = true
          })
          const current = () =>
            !closed &&
            !!opening &&
            !opening.signal.aborted &&
            !editor.signal.aborted &&
            projects()?.currentSession.peek() === opening
          const lease = executorId
            ? executors().acquireExecutor(editor)
            : undefined
          if (isErr(lease)) return lease
          if (lease) onDispose(lease.release)

          return {
            revision,
            title,
            runAutomatically,
            slides,
            slideShortcuts: slides || customView ? slideShortcuts : undefined,
            customView: customView && {
              documentTheme: customView.documentTheme,
              render(state: CustomViewState) {
                if (!current())
                  return new Error('The plugin document has closed')
                const reply = invokeData(customView.render, { ...state })
                return isErr(reply) ? reply : readCustomView(reply.value)
              },
              onAction(state: CustomViewState, action: string) {
                if (!current())
                  return new Error('The plugin document has closed')
                const reply = invokeData(customView.onAction, {
                  ...state,
                  action,
                })
                return isErr(reply)
                  ? reply
                  : readCustomViewAction(reply.value, state.pageCount)
              },
            },
            editTitle: edit?.title,
            canEditInline: inlineEditing
              ? () => current() && !editor.readOnly.peek()
              : undefined,
            async run(page: number, mounted: () => boolean) {
              if (!current() || !mounted())
                return new Error(
                  'Open a project document to use this plugin view'
                )
              const version = revision.peek()
              const raw = editor.contents.peek()
              const document = {
                text: editor.state.doc.toString(),
                revision: String(++nextSnapshot),
              }
              const valid = () =>
                mounted() && current() && version === revision.peek()
              let result: unknown = null
              if (executorId && lease) {
                const capability = capabilities().find(
                  ({ id }) => id === executorId
                )
                const execute = capability && runners.get(capability)
                if (!execute)
                  return new Error('The view executor is unavailable')
                result = await execute(lease.executor, {
                  document,
                  editor,
                  raw,
                  valid,
                })
                if (isErr(result)) return result
              }
              if (!valid())
                return new Error('The document changed. Run the view again.')
              const reply = await (invokeDataAsync ?? invokeData)(render, {
                document,
                result,
                page,
              })
              if (!valid())
                return new Error('The document changed. Run the view again.')
              if (isErr(reply)) return reply
              const content = viewContent(reply.value, document)
              if (isErr(content)) return content
              return { content, document, result, version, raw }
            },
            apply(
              run: {
                document: DocumentSnapshot
                result: unknown
                version: number
              },
              page: number
            ) {
              const valid = () =>
                current() &&
                !editor.readOnly.peek() &&
                run.version === revision.peek()
              if (!edit || !valid())
                return new Error(
                  'The document changed or is read-only. Run the view again.'
                )
              const reply = invokeData(edit.callback, {
                document: run.document,
                result: run.result,
                page,
              })
              if (isErr(reply)) return reply
              const changes = documentChanges(reply.value, run.document)
              if (isErr(changes)) return changes
              if (!valid())
                return new Error(
                  'The document changed before the edit could be applied'
                )
              editor.dispatch({
                changes,
                annotations: isolateHistory.of('full'),
              })
            },
          }
        })({
          id: `${namespace}.view.${item.id}`,
          label: title,
          matches: item.matches,
          priority: -200,
          Component: (props) =>
            createElement(ProjectMarkdownFiles, {
              editor: props.editor,
              services: markdownFiles,
              children: createElement(CommunityDocumentView, props),
            }),
        })
        return contribute(editorViewsFacet, () => view)
      },
    },
  ]
}
