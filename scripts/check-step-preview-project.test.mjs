import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const checkScript = fileURLToPath(
  new URL('./check-step-preview-project.mjs', import.meta.url)
)
const wasm = new URL(
  '../.vite/renderer/main_window/kcl_wasm_lib_bg.wasm',
  import.meta.url
)
test(
  'checks the shipped editor interpreter on a sealed KCL project',
  { skip: !existsSync(wasm) },
  async (t) => {
    const project = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-kcl-'))
    t.after(() => fs.rm(project, { recursive: true, force: true }))
    const run = async (code) => {
      await fs.writeFile(path.join(project, 'main.kcl'), code)
      return JSON.parse(
        execFileSync(
          process.execPath,
          ['--no-warnings', checkScript, project],
          { encoding: 'utf8' }
        )
      )
    }
    await fs.writeFile(path.join(project, 'sizes.kcl'), 'export width = 4mm')
    assert.deepEqual(
      await run('import width from "sizes.kcl"\ndepth = width * 2'),
      { status: 'pass' }
    )
    const arc = await run(
      '@settings(kclVersion = 3.0)\npart = sketch(on = XY) {\n segment = arc(start = [2mm, 0mm], end = [0mm, 2mm], center = [0mm, 0mm])\n}'
    )
    assert.equal(arc.status, 'error')
    assert.match(
      arc.reason,
      /main.kcl line 3.*start x must be a sketch var.*arc\(start =/
    )
    const vertical = await run(
      '@settings(kclVersion = 3.0)\npart = sketch(on = XY) {\n segment = line(start=[var 0mm, var 0mm], end=[var 2mm, var 2mm])\n vertical([segment.start, segment.end])\n}'
    )
    assert.equal(vertical.status, 'error')
    assert.match(
      vertical.reason,
      /main.kcl line 4.*vertical.*requires a value with type/
    )
  }
)
