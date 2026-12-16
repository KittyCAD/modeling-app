import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { listLocalCamRuns } from '@src/lib/cam/localPrograms'
import { runFeatureCam, runLocalCam } from '@src/lib/runLocalCam'
import { expect, it } from 'vitest'

it.skipIf(process.platform !== 'linux')(
  'passes the configured FreeCAD executable to the CAM script and lists the finished run',
  async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zds-cam-'))
    const freecad = path.join(directory, 'local FreeCADCmd')
    const script = path.join(directory, 'CAM runner.bash')
    const outputDirectory = path.join(directory, 'output')
    try {
      await writeFile(freecad, '#!/bin/bash\ncat -- "$1"\n', { mode: 0o700 })
      await writeFile(
        script,
        'set -eu\ntest "$CAM_PLAN_ONLY" = 0\nmkdir -- "$2"\n"$FREECAD" "$1" > "$2/part.nc"\nprintf "%s" "${FINISH_STEPOVER_PERCENT:-}" > "$2/stepover"\n'
      )
      const step = new TextEncoder().encode('STEP fixture')
      const sourcePath = '/project/main.kcl'
      const run = await runLocalCam(
        step,
        { script, freecad, outputDirectory },
        sourcePath,
        '/project'
      )
      expect(run.sourcePath).toBe(sourcePath)
      expect(run.projectPath).toBe('/project')
      expect(run.programs.map(({ name }) => name)).toEqual(['part.nc'])
      expect(await readFile(path.join(run.directory, 'part.nc'), 'utf8')).toBe(
        'STEP fixture'
      )
      expect(await listLocalCamRuns(outputDirectory, '/project')).toEqual([run])
      const trial = await runLocalCam(
        step,
        { script, freecad, outputDirectory },
        sourcePath,
        '/project',
        {
          finish_stepover_percent: 45,
        }
      )
      expect(trial.directory).not.toBe(run.directory)
      expect(
        await readFile(path.join(trial.directory, 'stepover'), 'utf8')
      ).toBe('45')
      expect(
        await readFile(path.join(trial.directory, 'cam-report.txt'), 'utf8')
      ).toContain('Finishing stepover 45%')
      await expect(
        runLocalCam(
          step,
          { script, freecad, outputDirectory },
          sourcePath,
          '/project',
          {
            finish_stepover_percent: 101,
          }
        )
      ).rejects.toThrow('whole percent between 1 and 100')

      await writeFile(
        script,
        'set -eu\nmkdir -- "$2"\ntouch "$2/partial.nc"\necho "FreeCAD failed" >&2\nexit 1\n'
      )
      await expect(
        runLocalCam(step, { script, freecad, outputDirectory })
      ).rejects.toThrow('FreeCAD failed')
      const runs = await listLocalCamRuns(outputDirectory, '/project')
      expect(runs).toHaveLength(2)
      expect(runs).toEqual(expect.arrayContaining([run, trial]))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)

it.skipIf(process.platform !== 'linux')(
  'archives the selected UUIDs and publishes roughing and finishing in order',
  async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zds-feature-cam-'))
    const outputDirectory = path.join(directory, 'output')
    const freecad = path.join(directory, 'FreeCADCmd')
    const uuid = '5d997439-829c-4462-9d4f-c3f187a89a24'
    try {
      await writeFile(
        freecad,
        '#!/bin/bash\nset -eu\ncp -- "$4" "$5/001-1-roughing.nc"\ncp -- "$4" "$5/001-2-finishing.nc"\nprintf "001-1-roughing.nc\\t0\\t90\\tRoughing\\n001-2-finishing.nc\\t0\\t90\\tFinishing\\n" > "$5/programs.tsv"\nprintf "1\\n" > "$5/completed-features.txt"\n',
        { mode: 0o700 }
      )
      const archive = Buffer.from('Rhino fixture')
      const selection = {
        sourcePath: '/project/main.kcl',
        projectPath: '/project',
        label: 'Pockets and recesses',
        parameters: { finish_stepover_percent: 45 },
        features: [
          {
            id: 'pocket:1',
            kind: 'pocket',
            faceIds: [uuid],
            targetIds: [uuid],
            approach: [1, 0, 0],
          },
        ],
      }
      const run = await runFeatureCam(
        { ...selection, archive: archive.toString('base64') },
        { freecad, outputDirectory }
      )
      expect(run).toMatchObject({
        sourcePath: selection.sourcePath,
        projectPath: selection.projectPath,
        label: 'Pockets and recesses · Finishing stepover 45%',
        completedFeatures: 1,
        programs: [
          {
            name: '001-1-roughing.nc',
            label: 'Roughing',
            rotateX: 0,
            rotateY: 90,
          },
          {
            name: '001-2-finishing.nc',
            label: 'Finishing',
            rotateX: 0,
            rotateY: 90,
          },
        ],
      })
      expect(
        await readFile(path.join(run.directory, '001-1-roughing.nc'))
      ).toEqual(archive)
      expect(
        JSON.parse(
          await readFile(
            path.join(run.directory, 'feature-selection.json'),
            'utf8'
          )
        )
      ).toEqual(selection)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
