// Run from the repository root with a directory containing the pinned files.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const source = process.argv[2]
function read(name, expected) {
  const data = readFileSync(join(source, name))
  if (createHash('sha256').update(data).digest('hex') !== expected)
    throw new Error('Unexpected Potion file: ' + name)
  return data
}
const tokenizer = JSON.parse(
  read(
    'tokenizer.json',
    'e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50'
  )
)
const model = read(
  'model.safetensors',
  'f95ffde02ad06f63ae38eb9d400038cd5ccaf8411ec3cb650c6025113f96cbb8'
)
const vocab = Object.entries(tokenizer.model.vocab)
  .sort((a, b) => a[1] - b[1])
  .map(([word]) => word)
const data = new Float32Array(
  model.buffer,
  model.byteOffset + 8 + Number(model.readBigUInt64LE())
)
const bytes = Buffer.alloc(vocab.length * 68)
for (let row = 0; row < vocab.length; row++) {
  const vector = data.subarray(row * 64, row * 64 + 64)
  const scale = Math.max(...vector.map(Math.abs)) / 127 || 1
  bytes.writeFloatLE(scale, row * 68)
  vector.forEach((value, i) =>
    bytes.writeInt8(Math.round(value / scale), row * 68 + 4 + i)
  )
}
writeFileSync('src/lib/semanticSearch/model/vocab.txt', vocab.join('\n'))
writeFileSync(
  'src/lib/semanticSearch/model/potion.b64',
  bytes.toString('base64')
)
