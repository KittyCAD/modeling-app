export const maxResultBytes = 100 * 1024 * 1024
export const maxVolumeBytes = 64 * 1024 * 1024

export function resultFileLimit(name: string) {
  return name === 'fields.vtu' ? maxVolumeBytes : maxResultBytes
}
