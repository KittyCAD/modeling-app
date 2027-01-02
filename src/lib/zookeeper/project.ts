import { matchesChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { promptSource } from '@src/lib/zookeeper/projectPaths'
import type { drafts } from '@src/lib/zookeeper/drafts'
import { getRelativePathIfContained } from '@src/lib/paths'
import fs from '@src/lib/fs-zds'
import { Socket, sendAuthorization } from '@src/lib/socket'
import { withZookeeperWebSocketURL } from '@src/lib/withBaseURL'
import { getProjectIdFromProjectTomlContents } from '@src/lib/projectTomlMetadata'
import {
  PROJECT_SETTINGS_FILE_NAME,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { makeProjectZookeeperConversationStore } from '@src/lib/zookeeper/zookeeperConversationStore'

import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import type {
  OpenProjectSession,
  ProjectSessionService,
  ProjectSourcesService,
} from '@src/lib/projectSession/next/contract'
import type { ProjectEditing } from '@src/lib/projectSession/registry/projectEditing'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import type { recentChats } from '@src/lib/zookeeper/chats'
import type { ConversationInputs } from '@src/lib/zookeeper/conversation'

/** Bind every read and write to the opening that received the prompt. */
export function projectConversation({
  opening,
  store: privateDrafts,
  bind,
  storage,
  sessions,
  capture,
  buffers,
  buffersSaved,
  account,
  recent,
  environment,
  providers,
}: {
  store: ReturnType<typeof drafts>
  opening: OpenProjectSession
  bind: NonNullable<ProjectEditing['value']>
  storage: FileOperationsRegistryService
  sessions: Pick<ProjectSessionService, 'retain'>
  capture: ProjectSourcesService
  buffersSaved: () => boolean
  buffers: Pick<EditorsService, 'editors' | 'openingFor'>
  account: Pick<AuthRegistryService, 'token'>
  recent: Pick<
    ReturnType<typeof recentChats>,
    'remember' | 'selected' | 'select' | 'rows' | 'ready'
  >
  environment: string
  providers: () => readonly ((root: string) => ProjectStorage | undefined)[]
}): ConversationInputs {
  let connectedToken: string | undefined
  const sources = capture.forOpening(opening)
  const project = opening.project.peek()
  const root = project.contents.path
  const ref = project.storage
    ? { kind: 'cloud' as const, id: project.storage.projectId }
    : { kind: 'local' as const, path: root }
  const { projectOperations, refreshOpening } = bind(opening)
  const store = makeProjectZookeeperConversationStore(
    storage,
    root,
    environment
  )
  const projectId = async () =>
    getProjectIdFromProjectTomlContents(
      await opening.files.read(PROJECT_SETTINGS_FILE_NAME)
    )
  return {
    async restore() {
      const choice = await recent.selected(ref)
      if (choice !== undefined) return choice ?? undefined
      const key = await projectId().catch(() => undefined)
      if (key) {
        const history = await store.readHistory(key)
        if (history.ids.length) return history.resumeId
      }
      // Older projects without a settings file can still have a personal link.
      await recent.ready
      return recent.rows
        .peek()
        .find((row) => matchesChatProject(project, row.project))?.id
    },
    selected: (id) => recent.select(ref, id ?? null),
    retain: () => sessions.retain(opening),
    draftFor: (id) => privateDrafts.get(JSON.stringify([ref, id])),
    sourceVersion() {
      if (
        opening.signal.aborted ||
        !opening.project.peek().metadata.readWriteAccess
      )
        return new Error('Choose an editable project.')
      return sources.revision.peek()
    },
    revision: () => {
      if (!project.storage || !buffersSaved()) return
      return providers()
        .map((resolve) => resolve(root))
        .find(Boolean)
        ?.savedRevision?.()
    },
    connectionCurrent: () => connectedToken === account.token.peek(),
    connect: (id, signal) => {
      connectedToken = account.token.peek()
      if (!connectedToken)
        return Promise.reject(new Error('Sign in to use Zookeeper.'))
      return Socket(
        WebSocket,
        withZookeeperWebSocketURL(id),
        undefined,
        signal
      ).then((socket) => {
        socket.binaryType = 'arraybuffer'
        return socket
      })
    },
    authenticate(socket) {
      if (!connectedToken || connectedToken !== account.token.peek())
        return new Error('Sign-in changed. Send again to reconnect.')
      sendAuthorization(socket, connectedToken)
      return undefined
    },
    async capture(active) {
      const file =
        active &&
        /\.(kcl|md|markdown)$/i.test(active) &&
        !/(?:^|[\\/])\./.test(active)
          ? active
          : fs.join(root, project.metadata.defaultFile ?? PROJECT_ENTRYPOINT)
      const relative = getRelativePathIfContained(root, file)?.replaceAll(
        '\\',
        '/'
      )
      if (!relative || !opening.project.peek().metadata.readWriteAccess)
        return Promise.reject(new Error('Choose an editable project.'))
      const id = await projectId().catch(() => undefined)
      const editor = buffers.editors
        .peek()
        .find(
          (item) =>
            item.src.peek() === file && buffers.openingFor(item) === opening
        )
      const contents =
        editor?.contents.peek() ?? (await opening.files.read(relative))
      if (opening.signal.aborted)
        return Promise.reject(new Error('Project changed.'))
      const snapshot = await sources.capture({
        document: { src: file, contents },
        unnamedPath: file,
        signal: opening.signal,
        include: (path) =>
          promptSource(
            getRelativePathIfContained(root, path)?.replaceAll('\\', '/') ?? ''
          ),
      })
      if (snapshot instanceof Error) return Promise.reject(snapshot)
      if (opening.signal.aborted)
        return Promise.reject(
          new Error('Project changed during capture. Send again.')
        )
      const current_files: Record<string, number[]> = {}
      for (const [path, bytes] of snapshot.files) {
        const key = getRelativePathIfContained(root, path)?.replaceAll(
          '\\',
          '/'
        )
        if (key && promptSource(key)) current_files[key] = Array.from(bytes)
      }
      return {
        project_id: project.storage
          ? 'cloud:' + project.storage.projectId
          : 'local:' + (id ?? root),
        project_name: project.contents.name,
        active_file: relative,
        current_files,
      }
    },
    async remember(id, text) {
      const recorded = recent.remember({
        id,
        project: ref,
        projectName:
          opening.project.peek().metadata.title ||
          opening.project.peek().contents.name,
        title: text.slice(0, 72),
        updated: Date.now(),
      })
      await Promise.all([recorded, recent.select(ref, id)])
    },
    async associate(id, signal) {
      const key = await projectId().catch(() => undefined)
      if (key && !signal.aborted && !opening.signal.aborted)
        await store.saveProjectConversationId({
          projectId: key,
          conversationId: id,
        })
    },
    begin: projectOperations.beginGroup,
    async apply(group, edits) {
      // Cloud writes arrive through the storage provider's refresh.
      if (project.storage) return
      const entry =
        opening.project.peek().metadata.defaultFile ?? PROJECT_ENTRYPOINT
      const protectedPath = fs.join(root, entry).toLowerCase()
      const permitted = edits.filter(
        (edit) =>
          edit.contents !== null ||
          fs.join(root, edit.path).toLowerCase() !== protectedPath
      )
      if (!permitted.length) return
      await group.applyEdits(
        root,
        permitted.map((edit) => ({
          ...edit,
          path: fs.join(root, edit.path),
        }))
      )
      await refreshOpening()
    },
  }
}
