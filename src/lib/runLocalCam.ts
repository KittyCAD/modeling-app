import type { CamRun } from '@src/lib/cam/types'

export async function runLocalCam(step: unknown): Promise<CamRun> {
  if (!(step instanceof Uint8Array) || step.byteLength === 0) {
    return Promise.reject(new Error('CAM requires a nonempty STEP export.'))
  }

  return Promise.reject(new Error('CAM generation is not configured yet.'))
}
