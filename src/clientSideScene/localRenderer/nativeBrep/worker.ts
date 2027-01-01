import type {
  NativeBrepSceneSnapshot,
  NativeBrepSnapshot,
} from '@src/clientSideScene/localRenderer/nativeBrep/snapshot'
import { readRhinoPreview } from '@src/clientSideScene/localRenderer/nativeBrep/readRhinoPreview'
import init, {
  PreviewTessellator,
} from '@rust/display-tessellation/pkg/display_tessellation.js'
import wasmUrl from '@rust/display-tessellation/pkg/display_tessellation_bg.wasm?url'
import {
  MAX_PREVIEW_BYTES,
  type TessellationRequest,
  type TessellationResponse,
} from '@src/clientSideScene/localRenderer/nativeBrep/protocol'

const initialized = init({ module_or_path: wasmUrl }).then(
  () => undefined,
  (error: unknown) => ({ error })
)
let latest: TessellationRequest | undefined
let running = false
type BodyMesh = {
  positions: Float32Array
  normals: Float32Array
  faceCount: number
}
const bodyCache = new Map<string, BodyMesh>()
const maxSceneTriangles = 200_000
const bodyCacheLimit = 32 * 1024 * 1024
const lastPreviewLimit = 32 * 1024 * 1024
let cacheBytes = 0
let lastPreview:
  | {
      snapshot: Uint8Array
      refinement: number
      response: Extract<TessellationResponse, BodyMesh>
    }
  | undefined

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  let offset = 0
  if (a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0) {
    const count = Math.floor(a.byteLength / 4)
    const left = new Uint32Array(a.buffer, a.byteOffset, count)
    const right = new Uint32Array(b.buffer, b.byteOffset, count)
    for (let i = 0; i < count; i++) {
      if (left[i] !== right[i]) return false
    }
    offset = count * 4
  }
  for (; offset < a.byteLength; offset++) {
    if (a[offset] !== b[offset]) return false
  }
  return true
}

function cacheBody(key: string, mesh: BodyMesh) {
  const bytes =
    key.length * 2 + mesh.positions.byteLength + mesh.normals.byteLength
  if (bytes > bodyCacheLimit) return
  const previous = bodyCache.get(key)
  if (previous)
    cacheBytes -=
      key.length * 2 +
      previous.positions.byteLength +
      previous.normals.byteLength
  bodyCache.delete(key)
  bodyCache.set(key, mesh)
  cacheBytes += bytes
  while (cacheBytes > bodyCacheLimit) {
    const oldest = bodyCache.entries().next().value
    if (!oldest) break
    const [key, mesh] = oldest
    bodyCache.delete(key)
    cacheBytes -=
      key.length * 2 + mesh.positions.byteLength + mesh.normals.byteLength
  }
}

self.onmessage = (event: MessageEvent<TessellationRequest>) => {
  latest = event.data
  if (!running) void drain()
}

async function drain() {
  running = true
  try {
    const initializationFailure = await initialized
    if (initializationFailure) {
      self.postMessage({
        id: latest?.id,
        error: `Wasm initialization failed: ${String(initializationFailure.error)}`,
      })
      latest = undefined
      return
    }
    while (latest) {
      const request = latest
      latest = undefined
      try {
        if (request.snapshot.length > MAX_PREVIEW_BYTES) {
          self.postMessage({
            id: request.id,
            error: 'Snapshot exceeds preview size limit',
          })
          continue
        }
        const binarySnapshot =
          typeof request.snapshot !== 'string' &&
          request.snapshot.buffer instanceof ArrayBuffer
            ? request.snapshot
            : undefined
        if (
          binarySnapshot &&
          lastPreview &&
          lastPreview.refinement === request.refinement &&
          sameBytes(binarySnapshot, lastPreview.snapshot)
        ) {
          self.postMessage({ ...lastPreview.response, id: request.id })
          continue
        }
        lastPreview = undefined
        const snapshot =
          typeof request.snapshot === 'string'
            ? request.snapshot
            : await readRhinoPreview(request.snapshot)
        if (snapshot instanceof Error) {
          self.postMessage({ id: request.id, error: snapshot.message })
          continue
        }
        const input = JSON.parse(snapshot) as Partial<NativeBrepSceneSnapshot> &
          Partial<NativeBrepSnapshot>
        const { version } = input
        if (version !== 1) {
          self.postMessage({
            id: request.id,
            error: 'Unsupported native B-rep snapshot version',
          })
          continue
        }
        if (
          (input.bodies !== undefined ||
            input.coordinateSystem !== undefined) &&
          input.coordinateSystem !== 'z-up'
        ) {
          self.postMessage({
            id: request.id,
            error: 'Unsupported native B-rep coordinate system',
          })
          continue
        }
        const snapshots = input.bodies
          ? input.bodies.map((body) =>
              JSON.stringify({
                version,
                brep: body.brep,
              } satisfies NativeBrepSnapshot)
            )
          : [snapshot]
        const keys = snapshots.map(
          (snapshot) => `${request.refinement}:${snapshots.length}:${snapshot}`
        )
        const currentKeys = new Set(keys)
        for (const [key, mesh] of bodyCache) {
          if (currentKeys.has(key)) continue
          bodyCache.delete(key)
          cacheBytes -=
            key.length * 2 + mesh.positions.byteLength + mesh.normals.byteLength
        }
        const chunks: BodyMesh[] = []
        const bodyErrors = [...(input.errors ?? [])]
        const skipBody = (index: number, message: string) => {
          const id = input.bodies?.[index]?.id
          bodyErrors.push(id ? `${id}: ${message}` : message)
        }
        let length = 0
        const tessellator = new PreviewTessellator(
          request.refinement,
          snapshots.length,
          maxSceneTriangles
        )
        const tessellateBody = (snapshot: string): BodyMesh => {
          const mesh = tessellator.tessellate(
            snapshot,
            maxSceneTriangles - length / 9
          )
          try {
            return {
              positions: mesh.positions(),
              normals: mesh.normals(),
              faceCount: mesh.face_count(),
            }
          } finally {
            mesh.free()
          }
        }
        const positionLimit = maxSceneTriangles * 9
        const triangleBudgetExceeded = 'Scene preview triangle budget exceeded'
        try {
          for (let i = 0; i < snapshots.length; i++) {
            if (length === positionLimit) {
              skipBody(i, triangleBudgetExceeded)
              continue
            }
            try {
              const cached = bodyCache.get(keys[i])
              const chunk =
                cached && cached.positions.length <= positionLimit - length
                  ? cached
                  : tessellateBody(snapshots[i])
              if (length + chunk.positions.length > positionLimit) {
                skipBody(i, triangleBudgetExceeded)
                continue
              }
              chunks.push(chunk)
              cacheBody(keys[i], chunk)
              length += chunk.positions.length
            } catch (error) {
              skipBody(
                i,
                error instanceof Error ? error.message : String(error)
              )
            }
          }
        } finally {
          tessellator.free()
        }
        if (bodyErrors.length > 0) {
          if (chunks.length === 0) {
            self.postMessage({ id: request.id, error: bodyErrors.join('; ') })
            continue
          }
          console.warn(
            '[Native B-rep preview] Skipped bodies',
            JSON.stringify(bodyErrors)
          )
        }
        const positions = new Float32Array(length)
        const normals = new Float32Array(length)
        let offset = 0
        let faceCount = 0
        for (const chunk of chunks) {
          faceCount += chunk.faceCount
          positions.set(chunk.positions, offset)
          normals.set(chunk.normals, offset)
          offset += chunk.positions.length
        }
        if (input.coordinateSystem === 'z-up') {
          for (const array of [positions, normals]) {
            for (let i = 0; i < array.length; i += 3) {
              const y = array[i + 1]
              array[i + 1] = array[i + 2]
              array[i + 2] = -y
            }
          }
        }
        const response = {
          id: request.id,
          positions,
          normals,
          faceCount,
          ...(bodyErrors.length > 0 ? { omittedBodies: bodyErrors } : {}),
        }
        const previewBytes =
          (binarySnapshot?.byteLength ?? 0) +
          positions.byteLength +
          normals.byteLength
        if (binarySnapshot && previewBytes <= lastPreviewLimit) {
          lastPreview = {
            snapshot:
              binarySnapshot.buffer.byteLength === binarySnapshot.byteLength
                ? binarySnapshot
                : binarySnapshot.slice(),
            refinement: request.refinement,
            response,
          }
          self.postMessage(response)
        } else {
          self.postMessage(response, {
            transfer: [positions.buffer, normals.buffer],
          })
        }
      } catch (error) {
        const response: TessellationResponse = {
          id: request.id,
          error: error instanceof Error ? error.message : String(error),
        }
        self.postMessage(response)
      }
    }
  } catch (error) {
    self.postMessage({
      id: latest?.id,
      error: `Wasm initialization failed: ${String(error)}`,
    })
    latest = undefined
  } finally {
    running = false
  }
}
