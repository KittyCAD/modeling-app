export type CamProgram = {
  name: string
  label?: string
  rotateX: number
  rotateY: number
}

export type CamRun = {
  directory: string
  programs: CamProgram[]
  label?: string
  reportPaths?: string[]
  sourcePath?: string
  projectPath?: string
  completedFeatures?: number
  hasFaceTargets?: boolean
}

export type CamFaceLink = {
  stepFace: number
  faceId?: string
  role: 'depth-target' | 'drill-wall'
}

export type CamDfmReview = {
  archive: string
  isCurrent: () => boolean
  features: {
    id: string
    title: string
    targetFaceIds?: string[]
    cam?: CamFeature
  }[]
}

export type CamDfmSelection = {
  program: { file: string; name: string }
  target?: { review: CamDfmReview; faceIds: string[] }
}

export type CamFeature = {
  id: string
  kind: 'pocket' | 'blind-hole' | 'through-hole'
  faceIds: string[]
  targetIds: string[]
  approach: [number, number, number]
  bore?: { entry: [number, number, number]; diameter: number; depth: number }
  pocket?: { parentId?: string; cutterLimit?: number }
}

export type CamFeatureRequest = {
  archive: string
  label: string
  sourcePath: string
  projectPath?: string
  features: CamFeature[]
}

export type CamToolpath = {
  sceneGeneration: number | null
  positions: Float32Array
}

export type CamToolpathRequest = {
  bytes: Uint8Array
  program: CamProgram
}

export type CamToolpathResult =
  | { positions: Float32Array<ArrayBuffer> }
  | { error: string }
