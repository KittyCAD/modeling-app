declare module 'occt-import-js' {
  export interface StepMesh {
    attributes: { position: { array: number[] }; normal?: { array: number[] } }
    index: { array: number[] }
    color?: [number, number, number]
  }
  export default function init(options: { locateFile: () => string }): Promise<{
    ReadStepFile(
      bytes: Uint8Array,
      options: null
    ): { success: false } | { success: true; meshes: StepMesh[] }
  }>
}
