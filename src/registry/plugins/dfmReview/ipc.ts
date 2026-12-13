export const DFM_REVIEW_PLUGIN_ID = 'dfm-review'
export const DFM_RUN_CHANNEL = 'plugin:dfm-review:run'
export const DFM_CANCEL_CHANNEL = 'plugin:dfm-review:cancel'

export interface DfmCancelRequest {
  requestId: string
}

export interface DfmRunRequest extends DfmCancelRequest {
  archive: string
  cutterDiameterMm?: number
}

export interface DfmFaceProvenance {
  faces: {
    occt_face_id: number
    source_face_index: number
    uuid: string
  }[]
}

export type DfmRunResult =
  | {
      ok: true
      featureReport: unknown
      dfmReport: unknown
      faceProvenance: DfmFaceProvenance
      archiveSha256?: string
    }
  | { ok: false; error: string }
