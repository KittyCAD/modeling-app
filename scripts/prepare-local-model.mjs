import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

import model from '../local-modeling-model.json' with { type: 'json' }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const destination = path.join(root, 'assets', 'models', model.filename)
const temporary = `${destination}.part`

async function matchesPinnedModel(filename) {
  const file = await stat(filename).catch(() => undefined)
  if (!file || file.size !== model.sizeBytes) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex') === model.sha256
}

if (!(await matchesPinnedModel(destination))) {
  await mkdir(path.dirname(destination), { recursive: true })
  await rm(temporary, { force: true })
  const response = await fetch(model.url)
  if (!response.ok || !response.body) {
    throw new Error(`Unable to download the local model: HTTP ${response.status}`)
  }
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(temporary)
    )
    if (!(await matchesPinnedModel(temporary))) {
      throw new Error('Downloaded local model does not match its pinned checksum')
    }
    await rm(destination, { force: true })
    await rename(temporary, destination)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

console.log(`Prepared local model: ${destination}`)
