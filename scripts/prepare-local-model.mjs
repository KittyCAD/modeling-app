import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

import model from '../local-modeling-minilm.json' with { type: 'json' }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function matchesPinnedFile(filename, expected) {
  const file = await stat(filename).catch(() => undefined)
  if (!file || file.size !== expected.sizeBytes) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex') === expected.sha256
}

for (const file of model.files) {
  const destination = path.join(root, 'assets', 'models', model.repo, file.path)
  if (await matchesPinnedFile(destination, file)) continue

  const temporary = `${destination}.part`
  await mkdir(path.dirname(destination), { recursive: true })
  await rm(temporary, { force: true })
  const url = `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.path}`
  const response = await fetch(url)
  if (!response.ok || !response.body) {
    throw new Error(`Unable to download ${file.path}: HTTP ${response.status}`)
  }
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      createWriteStream(temporary)
    )
    if (!(await matchesPinnedFile(temporary, file))) {
      throw new Error(`${file.path} does not match its pinned checksum`)
    }
    await rm(destination, { force: true })
    await rename(temporary, destination)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

console.log(`Prepared local model: ${model.repo}`)
