export const keyboardUrl =
  'https://app.zoo.dev/project/39fe5ec5-4f3f-465d-80c8-655bbc194ce4'
export const keyboardProject = {
  title: 'DIY Macro Keyboard',
  file: 'main.kcl',
  keyboard: true,
}

export type BenchAction = 'inspect' | 'open' | 'choose' | 'close'
export type BenchMenu = {
  title: string
  busy: boolean
  issue: string
  canChoose: boolean
}

export type BenchGeometry = {
  positions: Float32Array<ArrayBuffer>
  normals: Float32Array<ArrayBuffer>
  colors: Float32Array<ArrayBuffer>
}

export type BenchDisplay = {
  title: string
  file: string
  keyboard: boolean
  demo?: boolean
  focused: boolean
}
