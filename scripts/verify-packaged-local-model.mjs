import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

import model from '../local-modeling-model.json' with { type: 'json' }

export default async function verifyPackagedLocalModel({
  appOutDir,
  packager,
}) {
  const modelsDir = path.join(packager.getResourcesDir(appOutDir), 'models')
  const expectedFiles = [model.filename, 'LICENSE.txt', 'NOTICE.txt']
  const files = (await readdir(modelsDir)).sort()
  if (files.join('\n') !== expectedFiles.sort().join('\n')) {
    throw new Error(`Unexpected packaged Mini model files: ${files.join(', ')}`)
  }

  const filename = path.join(modelsDir, model.filename)
  const file = await stat(filename)
  if (file.size !== model.sizeBytes) {
    throw new Error(`Packaged Mini model has the wrong size: ${file.size}`)
  }

  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  if (hash.digest('hex') !== model.sha256) {
    throw new Error('Packaged Mini model does not match its pinned checksum')
  }
}
