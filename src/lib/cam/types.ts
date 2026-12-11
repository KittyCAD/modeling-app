export type CamProgram = {
  name: string
  rotateX: number
  rotateY: number
}

export type CamRun = {
  directory: string
  programs: CamProgram[]
  reportPaths?: string[]
  sourcePath?: string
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
