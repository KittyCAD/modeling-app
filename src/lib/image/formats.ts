import type { EditorFileFormat } from '@src/lib/editors/registry/contract'

export const imageFormats = [
  { extension: '.png', representation: 'binary', mediaType: 'image/png' },
  { extension: '.jpg', representation: 'binary', mediaType: 'image/jpeg' },
  { extension: '.jpeg', representation: 'binary', mediaType: 'image/jpeg' },
  { extension: '.webp', representation: 'binary', mediaType: 'image/webp' },
  { extension: '.gif', representation: 'binary', mediaType: 'image/gif' },
  { extension: '.svg', representation: 'text', mediaType: 'image/svg+xml' },
] satisfies EditorFileFormat[]
