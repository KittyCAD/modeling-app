import type { MlCopilotServerMessage } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { isCodeTheSame } from '@src/lib/codeEditor'
import { prepareZookeeperNewFileRequest } from '@src/lib/zookeeper/projectFiles'
import {
  getZookeeperChangedFilePreviousCode,
  normalizeZookeeperPatchPath,
} from '@src/lib/zookeeper/zookeeperEditPatch'
import type { LaterEdit } from '@src/lib/zookeeper/zookeeperManagerMachine'

type SkippedVersion = {
  firstId?: string
  before: readonly (string | null)[]
  after: string | null
}

type PreparedEdit = NonNullable<
  ReturnType<typeof prepareZookeeperNewFileRequest>
>

/** Warnings follow the chat across openings for this account. Never retain
 * file contents here. An unidentified edit needs explicit dismissal. */
export class EditWarnings {
  private readonly skipped = signal(
    new Map<string, ReadonlySet<string | undefined>>()
  )

  record(path: string, conversationId: string, editId?: string) {
    const key = conversationKey(path, conversationId)
    const current = this.skipped.peek()
    const ids = current.get(key)
    if (ids?.has(editId)) return
    this.skipped.value = new Map(current).set(key, new Set(ids).add(editId))
  }

  saved(path: string, conversationId: string, editId: string) {
    const key = conversationKey(path, conversationId)
    const ids = this.skipped.peek().get(key)
    if (!ids?.has(editId)) return
    const remaining = new Set(ids)
    remaining.delete(editId)
    const chats = new Map(this.skipped.peek())
    if (remaining.size) chats.set(key, remaining)
    else chats.delete(key)
    this.skipped.value = chats
  }

  forChat(path: string, conversationId: string) {
    const key = conversationKey(path, conversationId)
    if (!this.skipped.value.has(key)) return
    return () => {
      const remaining = new Map(this.skipped.peek())
      remaining.delete(key)
      this.skipped.value = remaining
    }
  }
}

/** One project opening owns the receipts, even when its editor or socket
 * is replaced between two live edits. IDs include the conversation. */
export class EditReceipts {
  constructor(readonly warnings = new EditWarnings()) {}

  // Reserve a position with an empty list, then record only paths written.
  // A failed attempt is still recognizable on replay, but can be retried.
  readonly paths = new Map<string, readonly string[] | undefined>()
  // Replay can omit the last saved output of a cumulative patch. The
  // submitted files object changes on every new prompt and Continue.
  readonly submittedWrites = new WeakMap<
    object,
    Map<string, { run: string; contents: string | null }>
  >()
  // A verified edit can be skipped because a later output replaces it.
  // Pass its initial version only to that exact successor in the replay.
  private readonly skippedVersions = new Map<
    string,
    Map<string, SkippedVersion>
  >()
  // Only a live, verified edit that hit a version conflict may be retried
  // when its predecessor arrives. Keep no snapshots or file payloads here.
  readonly conflicts = new Map<string, string>()

  // Continue refreshes the snapshot. Only carry over acknowledged
  // versions that were still on disk when the new context was sent.
  resume(root: string, previous: object, files: Record<string, number[]>) {
    const saved = this.submittedWrites.get(previous)
    if (!saved) return
    const current = new Map(saved)
    for (const [path, { contents }] of saved) {
      const bytes =
        files[normalizeZookeeperPatchPath(fsZds.relative(root, path))]
      if (
        contents === null
          ? bytes !== undefined
          : !bytes ||
            !isCodeTheSame(
              contents,
              new TextDecoder().decode(Uint8Array.from(bytes))
            )
      )
        current.delete(path)
    }
    this.submittedWrites.set(files, current)
  }

  previousVersions(id: string, path: string, original: string | null) {
    const skipped = this.skippedVersions.get(id)?.get(path)
    return skipped?.after === original ? skipped.before : []
  }

  committed(id: string) {
    this.skippedVersions.delete(id)
    const notice = this.conflicts.get(id)
    this.conflicts.delete(id)
    return notice
  }

  // Resolve queued receipts at write time. A later edit may have been
  // received first and could still be writing when the older one arrives.
  supersededPaths(
    requestProjectPath: string,
    payload: PreparedEdit,
    editId: string | undefined,
    later: readonly LaterEdit[],
    retry: (response: MlCopilotServerMessage, index: number) => void
  ) {
    const laterIds = new Set<string>()
    const superseded = new Set<string>()
    const successors = new Map<string, string | undefined>()
    const retries = new Map<string, () => void>()
    for (const item of later) {
      const id = typeof item === 'string' ? item : item.id
      if (id) laterIds.add(id)
      if (id && (typeof item === 'string' || item.received)) {
        for (const path of this.paths.get(id) ?? []) {
          superseded.add(path)
          successors.delete(path)
        }
        if (!this.conflicts.has(id)) continue
      }
      if (typeof item === 'string') continue
      const change = prepareZookeeperNewFileRequest({
        toolOutput: item.response.tool_output.result,
        projectNameCurrentlyOpened: payload.requestedProjectName,
      })
      if (!change) continue
      for (const file of [...change.files, ...change.filesToDelete]) {
        const path = fsZds.join(
          requestProjectPath,
          normalizeZookeeperPatchPath(file.requestedFileName)
        )
        if (!superseded.has(path)) successors.set(path, id)
        superseded.add(path)
      }
      if (id && item.received)
        retries.set(id, () => retry(item.response, item.exchangeId))
    }
    // A -> B -> C can save C directly over A, but only if both
    // live edits were verified and their intermediate B agrees.
    const ready = new Set<string>()
    for (const file of [...payload.files, ...payload.filesToDelete]) {
      const name = normalizeZookeeperPatchPath(file.requestedFileName)
      const path = fsZds.join(requestProjectPath, name)
      const successor = successors.get(path)
      if (!successor) continue
      const change = payload.zookeeperEditPatch?.changed_files?.find(
        (item) => normalizeZookeeperPatchPath(item.path) === name
      )
      if (!change) continue
      const after =
        'requestedCode' in file && typeof file.requestedCode === 'string'
          ? file.requestedCode
          : null
      const original =
        change.status === 'created'
          ? null
          : getZookeeperChangedFilePreviousCode(change, after ?? '')
      if (original === undefined) continue
      const prior = editId
        ? this.skippedVersions.get(editId)?.get(path)
        : undefined
      const source = prior?.after === original ? prior : undefined
      const before = [...(source?.before ?? []), original]
      const versions: Map<string, SkippedVersion> =
        this.skippedVersions.get(successor) ?? new Map()
      // With C, B, A delivery, B may have been compacted already.
      // Prepend A only when its output is exactly B's input.
      const existing = versions.get(path)
      const tail =
        existing?.firstId && laterIds.has(existing.firstId)
          ? existing
          : undefined
      if (tail) {
        if (after !== tail.before[0]) continue
        before.push(...tail.before)
      }
      versions.set(path, {
        firstId: source?.firstId ?? editId,
        before,
        after: tail ? tail.after : after,
      })
      this.skippedVersions.set(successor, versions)
      ready.add(successor)
    }
    for (const id of ready) retries.get(id)?.()
    return superseded
  }
}
