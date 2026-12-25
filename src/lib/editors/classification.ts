import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import fsZds from '@src/lib/fs-zds'
import { matchesEditor } from '@src/lib/editors/matching'
import type {
  EditorClassification,
  EditorFileFormat,
  EditorLanguage,
} from '@src/lib/editors/registry/contract'

export function fileFormat(src: string, formats: readonly EditorFileFormat[]) {
  if (!formats.length) return undefined
  const extension = fsZds.extname(src).toLowerCase()
  return formats.find((format) => format.extension.toLowerCase() === extension)
}

/** An explicit language wins over source inference, without changing the buffer's path or text. */
export function createEditorClassification(
  src: ReadonlySignal<string | undefined>,
  contents: ReadonlySignal<string>,
  languages: ReadonlySignal<readonly EditorLanguage[]>,
  formats: ReadonlySignal<readonly EditorFileFormat[]>,
  binaryMediaType: string | undefined
) {
  const choice = signal<string | undefined>(undefined)
  const classification = computed<EditorClassification | undefined>(() => {
    if (binaryMediaType !== undefined) return { mediaType: binaryMediaType }
    const source = { src: src.value ?? '', contents: contents.value }
    const descriptors = languages.value
    const selected =
      descriptors.find((language) => language.id === choice.value) ??
      descriptors
        .filter((language) => matchesEditor(language.matches, source))
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))[0]
    if (selected)
      return { languageId: selected.id, mediaType: selected.mediaType }
    const format = source.src && fileFormat(source.src, formats.value)
    return format && format.representation === 'text'
      ? { mediaType: format.mediaType }
      : undefined
  })
  return {
    classification,
    select: (languageId: string | undefined): Error | undefined => {
      if (binaryMediaType !== undefined && languageId !== undefined)
        return new Error('Binary files cannot select a text language')
      if (
        languageId !== undefined &&
        !languages.peek().some((language) => language.id === languageId)
      )
        return new Error(`Unknown editor language: ${languageId}`)
      choice.value = languageId
    },
  }
}
