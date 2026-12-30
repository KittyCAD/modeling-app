import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { referenceLimits } from '@src/lib/playground/agentProtocol'
import { isArray } from '@src/lib/utils'

// The renderer supplies bytes only. Never accept a player-supplied filesystem
// path or fetch a remote URL on the player's behalf.
function decode(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > (referenceLimits.each * 4) / 3 + 32
  )
    return
  const comma = value.indexOf(',')
  const mime = value.slice(0, comma)
  if (mime !== 'data:image/png;base64' && mime !== 'data:image/jpeg;base64')
    return
  const raw = value.slice(comma + 1)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4) return
  const bytes = Buffer.from(raw, 'base64')
  if (bytes.length > referenceLimits.each) return
  const png = mime === 'data:image/png;base64'
  const magic = png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]
  if (!magic.every((n, i) => bytes[i] === n)) return
  return { bytes, ext: png ? 'png' : 'jpg' }
}
export function validReferences(
  values: unknown
): values is string[] | undefined {
  if (values === undefined) return true
  if (!isArray(values) || values.length > referenceLimits.count) return false
  let size = 0
  for (const value of values) {
    const file = decode(value)
    if (!file) return false
    size += file.bytes.length
    if (size > referenceLimits.total) return false
  }
  return true
}

export async function imageArgs(dir: string, values: string[]) {
  const args: string[] = []
  for (const [i, value] of values.entries()) {
    const file = decode(value)
    if (!file) return Promise.reject(new Error('Invalid reference image.'))
    const path = join(dir, 'image-' + String(i + 1) + '.' + file.ext)
    await writeFile(path, file.bytes, { flag: 'wx', mode: 0o600 })
    args.push('--image', path)
  }
  return args
}
