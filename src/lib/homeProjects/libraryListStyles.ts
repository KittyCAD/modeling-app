import type { ProjectCardClassNames } from '@kittycad/ui-components'
import { listStyles as rowStyles } from '@src/lib/homeProjects/listStyles'

export const listProjectCardClassNames: ProjectCardClassNames = {
  root: `${rowStyles.entry} group relative min-w-0`,
  openLink: `${rowStyles.row} ${rowStyles.libraryRow} !no-underline !text-default`,
  openLinkEnabled: '',
  thumbnailFrame: `${rowStyles.thumbnail} bg-2 text-2`,
  thumbnail: '',
  body: rowStyles.projectSummary,
  title: 'min-w-0 text-sm font-medium',
}

export const libraryListStyles = {
  toolbar: `${rowStyles.heading} ${rowStyles.toolbar}`,
  metadata: rowStyles.projectMetadata,
  current: `${rowStyles.projectEnd} gap-1.5`,
  rename: `${rowStyles.renameForm} min-w-0`,
}
