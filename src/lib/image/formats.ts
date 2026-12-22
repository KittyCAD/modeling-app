import fsZds from '@src/lib/fs-zds'

const raster = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
])

export const binaryExtensions = [...raster.keys()]
export const imageExtensions = [...binaryExtensions, '.svg']

export function imageType(src: string) {
  const extension = fsZds.extname(src).toLowerCase()
  return extension === '.svg' ? 'image/svg+xml' : raster.get(extension)
}
