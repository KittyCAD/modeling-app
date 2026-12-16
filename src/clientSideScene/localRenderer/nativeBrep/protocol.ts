export const MAX_PREVIEW_BYTES = 32 * 1024 * 1024

export function isPreviewFile(file: { name: string }) {
  return file.name.endsWith('.3dm') || file.name.endsWith('.3dm.zst')
}

export interface TessellationRequest {
  id: number
  snapshot: string | Uint8Array
  refinement: number
}

export type TessellationResponse =
  | {
      id: number
      positions: Float32Array
      normals: Float32Array
      faceCount: number
      omittedBodies?: string[]
    }
  | { id: number; error: string; unsupportedExport?: true }
