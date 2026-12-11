import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { listLocalCamRuns } from '@src/lib/cam/localPrograms'
import { expect, it } from 'vitest'

it('lists existing NC files by folder using manifest and legacy setup coordinates', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'cam-programs-'))
  try {
    const legacy = path.join(output, 'run-legacy', 'gcode')
    const current = path.join(output, 'run-current', 'gcode')
    const sourcePath = path.join(output, 'pocket-pocket', 'main.kcl')
    await Promise.all([
      mkdir(legacy, { recursive: true }),
      mkdir(current, { recursive: true }),
    ])
    await Promise.all([
      writeFile(path.join(legacy, '07-front-openings.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(legacy, '09-bottom-release.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(legacy, 'discovery.log'), ''),
      writeFile(path.join(current, 'custom.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(current, 'cam-report.txt'), 'Pocket CAM'),
      writeFile(path.join(current, 'machining-time.txt'), 'Total 0.495 h'),
      writeFile(path.join(current, 'source-path.txt'), `${sourcePath}\n`),
      writeFile(path.join(legacy, 'machining-time.txt'), 'Total 1.0 h'),
      writeFile(
        path.join(current, 'programs.tsv'),
        'custom.nc\t0\t90\nremoved.nc\t0\t0\n'
      ),
      writeFile(path.join(output, 'manual.NC'), 'G0 X0 Y0 Z0'),
    ])
    const runs = await listLocalCamRuns(output)
    expect(
      Object.fromEntries(
        runs.map(({ directory, programs }) => [directory, programs])
      )
    ).toEqual({
      [legacy]: [
        { name: '07-front-openings.nc', rotateX: -90, rotateY: 0 },
        { name: '09-bottom-release.nc', rotateX: 180, rotateY: 0 },
      ],
      [current]: [{ name: 'custom.nc', rotateX: 0, rotateY: 90 }],
      [output]: [{ name: 'manual.NC', rotateX: 0, rotateY: 0 }],
    })
    expect(runs.find((run) => run.directory === current)?.reportPaths).toEqual([
      path.join(current, 'cam-report.txt'),
      path.join(current, 'machining-time.txt'),
    ])
    expect(runs.find((run) => run.directory === current)?.sourcePath).toBe(
      sourcePath
    )
    expect(runs.find((run) => run.directory === legacy)?.reportPaths).toEqual([
      path.join(legacy, 'machining-time.txt'),
    ])
    expect(
      runs.find((run) => run.directory === output)?.reportPaths
    ).toBeUndefined()
    expect(await listLocalCamRuns(path.join(output, 'missing'))).toEqual([])
  } finally {
    await rm(output, { recursive: true, force: true })
  }
})
