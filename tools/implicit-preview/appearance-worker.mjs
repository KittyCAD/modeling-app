// Exercise opaque field materials and refusal recovery with the real local Engine.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startWorker } from './worker.mjs'

const [binary, output] = process.argv.slice(2)
assert.ok(binary && output, 'Use <Engine example> <fresh output directory>')
await mkdir(output)
const source = await readFile(
  new URL(
    '../../../engine/assets/tests/api/kcl/implicit/06-field-material.kcl',
    import.meta.url
  ),
  'utf8'
)
const impeller = await readFile(
  new URL(
    '../../public/kcl-samples/artificial-heart/impeller.kcl',
    import.meta.url
  ),
  'utf8'
)
const worker = await startWorker(resolve(binary))
const results = {}
try {
  const revisions = [
    { name: 'opaque', text: source, bodies: 3 },
    {
      name: 'transparency-refused',
      text: source.replace('roughness = 60', 'roughness = 60, opacity = 50'),
    },
    { name: 'recovered', text: source, bodies: 3 },
    { name: 'heart-impeller', text: impeller, bodies: 15 },
  ]
  for (const [index, { name, text, bodies }] of revisions.entries()) {
    const { payload, ...header } = await worker.run({
      mode: 'field',
      source: text,
      revision: index + 1,
    })
    results[name] = header
    if (bodies === undefined) {
      assert.match(header.error?.message ?? '', /transparent field material/i)
      assert.equal(header.bytes, 0)
      continue
    }
    assert.equal(header.nativeSolids, 0)
    assert.ok(!header.error, header.error)
    const scene = JSON.parse(Buffer.from(payload, 'base64').toString())
    const roots = scene.bodies || [scene]
    assert.equal(roots.length, bodies)
    assert.equal(new Set(roots.map(({ body }) => body)).size, bodies)
    const styled = roots.map(({ material }) => material)
    assert.ok(styled.every(Boolean))
    results[name].bodyCount = roots.length
    results[name].materials = styled
    if (bodies === 3) {
      assert.equal(
        styled.filter((material) => material.metalness === 0.25).length,
        2
      )
      assert.equal(
        styled.filter((material) => material.metalness === 0.5).length,
        1
      )
      assert.equal(scene.prototypes.length, 1)
    }
    await writeFile(
      `${output}/${name}.field.json`,
      JSON.stringify(scene, null, 2) + '\n'
    )
  }
} finally {
  await worker.close()
  await writeFile(
    `${output}/results.json`,
    JSON.stringify(results, null, 2) + '\n'
  )
}
