import toast from 'react-hot-toast'
import fsZds from '@src/lib/fs-zds'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import { rememberLineEndings } from '@src/lib/editors/textSource'
import { Transaction } from '@codemirror/state'
import {
  batch,
  effect,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import {
  projectIsVisible,
  watchProjectUpdates,
} from '@src/lib/cloudProjects/watchProjectUpdates'
import { projectFromCloudSnapshot } from '@src/lib/cloudProjects/next/snapshot'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'

const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

const adoptedSources = new WeakMap<
  Editor,
  { path: string; doc: Editor['state']['doc'] }
>()

export function markAdoptedCloudSource(editor: Editor) {
  const path = editor.src.peek()
  if (path) adoptedSources.set(editor, { path, doc: editor.state.doc })
}

export function isAdoptedCloudSource(editor: Editor) {
  const source = adoptedSources.get(editor)
  return source?.path === editor.src.peek() && source?.doc === editor.state.doc
}

/** One cloud opening owns its poller, snapshot veto, and editor subscriptions. */
export function watchCloudEditorSession({
  cloud,
  session,
  projects,
  editors,
  saving,
  activeTab,
}: {
  cloud: CloudStorageService
  session: OpenProjectSession
  projects: ProjectSessionService
  editors: EditorsService
  saving: EditorSave
  activeTab?: ReadonlySignal<string | undefined>
}) {
  const id = session.project.peek().storage?.projectId
  if (!id) return () => {}
  const root = session.project.peek().contents.path
  const paths = { relative: fsZds.relative, sep: fsZds.sep }
  const belongs = (src: string | undefined) =>
    !src || getContainedRelativePath(paths, root, src) !== undefined
  let disposed = false
  const current = () =>
    !disposed &&
    !session.signal.aborted &&
    projects.currentSession.peek() === session
  const clean = () =>
    current() &&
    editors.editors
      .peek()
      .filter(
        (editor) => Boolean(editor.src.peek()) && belongs(editor.src.peek())
      )
      .every((editor) => {
        const state = saving.state(editor).peek()
        return !state.dirty && !state.saving
      })
  const adoptText = (editor: Editor, stored: string) => {
    rememberLineEndings(editor, stored)
    const text = stored.replace(/\r\n?/g, '\n')
    const changes = buildMinimalDocumentChange(editor.contents.peek(), text)
    if (changes && saving.state(editor).peek().dirty)
      toast.error(
        'This project changed in the cloud. The latest cloud version replaced your unsaved edits.',
        { id: 'cloud-project-conflict' }
      )
    if (changes)
      editor.dispatch({
        changes,
        annotations: Transaction.addToHistory.of(false),
      })
    saving.adopt(editor, text)
    markAdoptedCloudSource(editor)
  }
  const stopSnapshots = cloud.watchSnapshots({
    projectId: id,
    canApply: clean,
    onRetrySaved: (files) => {
      if (!current()) return
      for (const editor of editors.editors.peek()) {
        const src = editor.src.peek()
        if (!src) continue
        const state = saving.state(editor).peek()
        if (!state.error || state.saving) continue
        const relative = getContainedRelativePath(paths, root, src)?.replaceAll(
          '\\',
          '/'
        )
        const file = files.find((file) => file.relativePath === relative)
        if (!file) continue
        const text = decoder.decode(file.data).replace(/\r\n?/g, '\n')
        if (editor.contents.peek() === text) saving.adopt(editor, text)
      }
    },
    onApply: (files, adoptedRemote) => {
      if (!current()) return
      if (!adoptedRemote && !clean()) return
      const contents = new Map(
        files.map((file) => [file.relativePath, file.data])
      )
      batch(() => {
        for (const editor of editors.editors.peek()) {
          const src = editor.src.peek()
          if (!belongs(src)) continue
          const relative =
            src === undefined
              ? undefined
              : getContainedRelativePath(paths, root, src)?.replaceAll(
                  '\\',
                  '/'
                )
          const bytes =
            relative === undefined ? undefined : contents.get(relative)
          if (bytes === undefined) {
            if (src) editors.closeEditor(editor.id)
          } else if (editor.binary) {
            editor.binary.value = bytes
          } else {
            adoptText(editor, decoder.decode(bytes))
          }
        }
        projects.updateProject(
          session,
          projectFromCloudSnapshot(session.project.peek(), files)
        )
      })
    },
  })
  // A background chat can advance the mount without updating a retained
  // document. Matching server and mount revisions won't replay that snapshot.
  const readSavedText = (editor: Editor) => {
    const src = editor.src.peek()
    if (
      editor.binary ||
      !src ||
      !belongs(src) ||
      !current() ||
      editor.signal.aborted
    )
      return
    const state = saving.state(editor).peek()
    if (state.dirty || state.saving) return
    const text = cloud.peekSavedText(src)
    if (text !== undefined && text !== editor.contents.peek())
      batch(() => adoptText(editor, text))
  }
  let needsReadback = false
  const updates = watchProjectUpdates({
    cloud,
    id,
    check: async (signal) => {
      const update = await cloud.checkForUpdates(
        id,
        () => clean() && projectIsVisible(),
        signal
      )
      if (needsReadback && projectIsVisible() && current()) {
        needsReadback = false
        if (!update.refreshed) editors.editors.peek().forEach(readSavedText)
      }
    },
    onError: reportRejection,
  })
  // Two Tabs can share one project opening and the same route.
  let previousTab: string | undefined
  const stopTab = effect(() => {
    const tab = activeTab?.value
    if (!tab) return
    if (previousTab && tab !== previousTab) updates.checkNow()
    previousTab = tab
  })
  const subscriptions = new Map<symbol, () => void>()
  const syncEditors = () => {
    const open = editors.editors.peek()
    for (const [id, stop] of subscriptions)
      if (!open.some((editor) => editor.id === id)) {
        stop()
        subscriptions.delete(id)
      }
    for (const editor of open) {
      if (subscriptions.has(editor.id)) continue
      readSavedText(editor)
      subscriptions.set(
        editor.id,
        editor.subscribe((update) => {
          if (!update.docChanged || !current()) return
          adoptedSources.delete(editor)
          const src = editor.src.peek()
          if (src && belongs(src)) cloud.editorChanged(src)
        })
      )
    }
  }
  const stopActivity = cloud.subscribeProjectChanges((projectId) => {
    if (projectId === id) needsReadback = true
  })
  const online = () => {
    if (current() && cloud.saves.peek().get(id)?.state === 'failed')
      void cloud.retry(id).catch(reportRejection)
  }
  window.addEventListener('online', online)
  const stopEditors = effect(() => {
    void editors.editors.value
    untracked(syncEditors)
  })
  const dispose = () => {
    if (disposed) return
    disposed = true
    session.signal.removeEventListener('abort', dispose)
    stopEditors()
    stopTab()
    updates.dispose()
    stopSnapshots()
    stopActivity()
    for (const stop of subscriptions.values()) stop()
    window.removeEventListener('online', online)
  }
  session.signal.addEventListener('abort', dispose, { once: true })
  if (session.signal.aborted) dispose()
  return dispose
}
