// Inspect rendered pixels in the material smoke test's default 1300×900 editor view.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'

for (const path of process.argv.slice(2)) {
  const png = PNG.sync.read(await readFile(path))
  assert.equal(png.width, 1300)
  assert.equal(png.height, 900)
  let red = 0
  let blue = 0
  for (let y = 220; y < 760; y++) {
    for (let x = 252; x < 745; x++) {
      const i = (y * png.width + x) * 4
      const [r, g, b] = png.data.subarray(i, i + 3)
      if (r > g + 24 && r > b + 24) red++
      if (b > r + 24 && b > g + 15) blue++
    }
  }
  assert.ok(red > 100 && blue > 100, `Missing colored surfaces in ${path}`)
  console.log(JSON.stringify({ path, red, blue }))
}
