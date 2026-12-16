import { posix } from '@chainner/node-path'
import {
  isStepFileExtension,
  type StepFileExtension,
} from '@src/lib/fileExtensions'

export function modelExtension(name: string) {
  const extension = posix.extname(name).slice(1).toLowerCase()
  return extension === '3dm' || isStepFileExtension(extension)
    ? extension
    : undefined
}

// Only the validated extension enters KCL, even for names containing quotes or newlines.
export function modelFiles(
  extension: StepFileExtension | '3dm',
  data: Uint8Array<ArrayBuffer>
) {
  const relativePath = `model.${extension}`
  const representation = isStepFileExtension(extension)
    ? '@(targetRepresentation = brep)\n'
    : ''
  return [
    { relativePath, data },
    {
      relativePath: 'main.kcl',
      data: new TextEncoder().encode(
        `@settings(kclVersion = 3.0)\n${representation}import "${relativePath}" as part\n`
      ),
    },
  ]
}
