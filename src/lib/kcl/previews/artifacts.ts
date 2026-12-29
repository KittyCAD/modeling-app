import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { PreviewModel } from '@src/lib/kcl/previews/cache'
import { baseUnitsUnion } from '@src/lib/settings/settingsTypes'
import { isArray, isRecord } from '@src/lib/utils'

export async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export type PreviewFormat<T> = {
  read: (source: Source, signal: AbortSignal) => Promise<T | undefined>
  write: (source: Source, value: T, signal: AbortSignal) => Promise<void>
}
type ProjectArtifacts = NonNullable<
  ReturnType<CloudStorageService['artifactsFor']>
>
type Source = {
  project: ProjectArtifacts
  name: string
  files: NonNullable<Awaited<ReturnType<ProjectArtifacts['list']>>>
}

function isPng(bytes: Uint8Array) {
  return [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)
}

export const snapshot: PreviewFormat<Uint8Array> = {
  async read({ project, name, files }, signal) {
    const file = files.get(name + '.png')
    if (file?.kind !== 'assembly_snapshot' || file.content_type !== 'image/png')
      return
    const bytes = await project.download(file, signal)
    if (bytes && isPng(bytes)) return bytes
  },
  async write({ project, name }, bytes, signal) {
    if (!isPng(bytes)) return
    await project.publish(
      [
        {
          name: name + '.png',
          kind: 'assembly_snapshot',
          data: new Blob([bytes.slice()], { type: 'image/png' }),
        },
      ],
      signal
    )
  },
}

// Only replay a self-contained binary glTF. A user upload must never direct the
// renderer to fetch an external buffer or texture.
function standaloneGlb(bytes: Uint8Array) {
  if (bytes.length < 20) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    return false
  const end = 20 + view.getUint32(12, true)
  if (end > bytes.length) return false
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)))
  return (
    doc?.asset?.version === '2.0' &&
    [doc.buffers, doc.images].every(
      (items) =>
        items === undefined ||
        (isArray(items) &&
          items.every((item) => isRecord(item) && !('uri' in item)))
    )
  )
}

type Details = Omit<PreviewModel, 'glb' | 'members' | 'artifacts'> & {
  glbHash: string
  members: [string, string[]][]
  artifacts: [string, unknown][]
}

function isDetails(value: unknown): value is Details {
  if (!isRecord(value)) return false
  const planes = value.defaultPlanes
  return (
    typeof value.glbHash === 'string' &&
    typeof value.unit === 'string' &&
    baseUnitsUnion.some((unit) => unit === value.unit) &&
    isRecord(value.defaultView) &&
    Object.values(value.defaultView).every((v) => typeof v === 'boolean') &&
    (planes === null ||
      (isRecord(planes) &&
        ['xy', 'xz', 'yz', 'negXy', 'negXz', 'negYz'].every(
          (key) => typeof planes[key] === 'string'
        ))) &&
    isArray(value.members) &&
    value.members.every(
      (row) =>
        isArray(row) &&
        typeof row[0] === 'string' &&
        isArray(row[1]) &&
        row[1].every((id) => typeof id === 'string')
    ) &&
    isArray(value.artifacts) &&
    value.artifacts.every(
      (row) =>
        isArray(row) &&
        typeof row[0] === 'string' &&
        isRecord(row[1]) &&
        typeof row[1].type === 'string'
    )
  )
}

/** Body IDs, view state and graph belong to exactly one execution, even when two
 * clients concurrently save previews with the same logical name. */
export const model: PreviewFormat<PreviewModel> = {
  async read({ project, name, files }, signal) {
    const binary = files.get(name + '.glb')
    const details = files.get(name + '.json')
    if (
      binary?.kind !== 'assembly_glb' ||
      details?.kind !== 'assembly_scene' ||
      binary.content_type !== 'model/gltf-binary' ||
      details.content_type !== 'application/json'
    )
      return
    const [glb, bytes] = await Promise.all([
      project.download(binary, signal),
      project.download(details, signal),
    ])
    if (!glb || !bytes || !standaloneGlb(glb)) return
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (!isDetails(data) || data.glbHash !== binary.sha256) return
    const paths = new Map(
      [...project.inputs].map(([path, relative]) => [relative, path])
    )
    const members = new Map<string, string[]>()
    for (const [relative, bodies] of data.members) {
      const path = paths.get(relative)
      if (!path) return
      members.set(path, bodies)
    }
    return {
      glb,
      unit: data.unit,
      defaultPlanes: data.defaultPlanes,
      defaultView: data.defaultView,
      members,
      artifacts: new Map(data.artifacts) as PreviewModel['artifacts'],
    }
  },
  async write(
    { project, name },
    { glb, members, artifacts, defaultPlanes, defaultView, unit },
    signal
  ) {
    // Keep mount paths out of portable artifacts.
    const relativeMembers: Details['members'] = []
    for (const [path, bodies] of members) {
      const relative = project.inputs.get(path)
      if (!relative) return
      relativeMembers.push([relative, bodies])
    }
    const details: Details = {
      glbHash: await digest(glb),
      members: relativeMembers,
      artifacts: [...artifacts],
      defaultPlanes,
      defaultView,
      unit,
    }
    await project.publish(
      [
        {
          name: name + '.glb',
          kind: 'assembly_glb',
          data: new Blob([glb], { type: 'model/gltf-binary' }),
        },
        {
          name: name + '.json',
          kind: 'assembly_scene',
          data: new Blob([JSON.stringify(details)], {
            type: 'application/json',
          }),
        },
      ],
      signal
    )
  },
}
