import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { listLocalCamRuns } from '@src/lib/cam/localPrograms'
import { expect, it } from 'vitest'

it('lists project-owned NC files and preserves legacy setup coordinates', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'cam-programs-'))
  try {
    const legacy = path.join(output, 'run-legacy', 'gcode')
    const current = path.join(output, 'run-current', 'gcode')
    const project = path.join(output, 'pocket-pocket')
    const nestedProject = path.join(project, 'fixture')
    const sourcePath = path.join(project, 'main.kcl')
    const siblingModels = path.join(project, 'parts')
    const other = path.join(output, 'run-other', 'gcode')
    await Promise.all([
      mkdir(legacy, { recursive: true }),
      mkdir(current, { recursive: true }),
      mkdir(nestedProject, { recursive: true }),
      mkdir(siblingModels, { recursive: true }),
      mkdir(other, { recursive: true }),
    ])
    await Promise.all([
      writeFile(path.join(legacy, '07-front-openings.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(legacy, '09-bottom-release.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(legacy, 'discovery.log'), ''),
      writeFile(
        path.join(legacy, 'source-path.txt'),
        path.join(siblingModels, 'part.kcl')
      ),
      writeFile(path.join(current, 'custom.nc'), 'G0 X0 Y0 Z0'),
      writeFile(path.join(current, 'cam-report.txt'), 'Pocket CAM'),
      writeFile(path.join(current, 'machining-time.txt'), 'Total 0.495 h'),
      writeFile(path.join(current, 'source-path.txt'), `${sourcePath}\n`),
      writeFile(path.join(current, 'project-path.txt'), project),
      writeFile(path.join(project, 'project.toml'), ''),
      writeFile(path.join(nestedProject, 'project.toml'), ''),
      writeFile(path.join(other, 'other.nc'), 'G0 X0 Y0 Z0'),
      writeFile(
        path.join(other, 'source-path.txt'),
        path.join(nestedProject, 'main.kcl')
      ),
      writeFile(path.join(current, 'run-label.txt'), 'Blind holes\n'),
      writeFile(path.join(current, 'completed-features.txt'), '3\n'),
      writeFile(path.join(legacy, 'machining-time.txt'), 'Total 1.0 h'),
      writeFile(
        path.join(current, 'programs.tsv'),
        'custom.nc\t0\t90\tbore:42\nremoved.nc\t0\t0\n'
      ),
      writeFile(path.join(output, 'manual.NC'), 'G0 X0 Y0 Z0'),
    ])
    const runs = await listLocalCamRuns(output, project)
    expect(
      Object.fromEntries(
        runs.map(({ directory, programs }) => [directory, programs])
      )
    ).toEqual({
      [legacy]: [
        { name: '07-front-openings.nc', rotateX: -90, rotateY: 0 },
        { name: '09-bottom-release.nc', rotateX: 180, rotateY: 0 },
      ],
      [current]: [
        { name: 'custom.nc', label: 'bore:42', rotateX: 0, rotateY: 90 },
      ],
    })
    expect(runs.find((run) => run.directory === current)?.reportPaths).toEqual([
      path.join(current, 'cam-report.txt'),
      path.join(current, 'machining-time.txt'),
    ])
    expect(runs.find((run) => run.directory === current)?.sourcePath).toBe(
      sourcePath
    )
    expect(runs.find((run) => run.directory === current)?.label).toBe(
      'Blind holes'
    )
    expect(
      runs.find((run) => run.directory === current)?.completedFeatures
    ).toBe(3)
    expect(runs.find((run) => run.directory === legacy)?.reportPaths).toEqual([
      path.join(legacy, 'machining-time.txt'),
    ])
    expect(runs.find((run) => run.directory === current)?.projectPath).toBe(
      project
    )
    expect(
      (await listLocalCamRuns(output, nestedProject)).map(
        ({ directory }) => directory
      )
    ).toEqual([other])
    expect(await listLocalCamRuns(output, siblingModels)).toEqual([])
    expect(await listLocalCamRuns(output, `${project}-copy`)).toEqual([])
    expect(
      await listLocalCamRuns(path.join(output, 'missing'), project)
    ).toEqual([])
  } finally {
    await rm(output, { recursive: true, force: true })
  }
})
