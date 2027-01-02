import fc from 'fast-check'
import { expect, it } from 'vitest'
import type { MlCopilotFile } from '@kittycad/lib'
import { simulationRuns } from '@src/lib/simulation/run'

it('restores each job’s best available copy of a plot across duplicate replay frames', () => {
  const jobs = [
    'de39cf11-01da-41d5-9405-490cc3272e68',
    '6ef85932-37f4-47e4-a660-c05c771f500d',
  ]
  const frame = fc.record({
    job: fc.constantFrom(...jobs),
    copy: fc.constantFrom('missing', 'reference', 'inline', 'unavailable'),
  })
  fc.assert(
    fc.property(fc.array(frame, { minLength: 1, maxLength: 40 }), (history) => {
      const frames = history.map(({ job, copy }, seq) => {
        const file: MlCopilotFile = {
          name: 'pressure.png',
          mimetype: 'image/png',
          data: copy === 'inline' ? [seq] : [],
          metadata: {
            artifact_id: job,
            export_format: 'png',
            execution_job_id: job,
            ...(copy === 'unavailable' && {
              zoo_replay_error: 'attachment_unavailable',
            }),
          },
          ...(copy === 'reference' || copy === 'unavailable'
            ? { attachment_ref: { prompt_id: job, seq, index: 0 } }
            : {}),
        }
        return { files: { files: [file] } }
      })
      const { runs } = simulationRuns(frames)
      const seen = new Set(history.map((event) => event.job))
      expect(runs).toHaveLength(seen.size)
      for (const job of seen) {
        const files = runs.find((run) => run.job === job)?.files
        expect(files).toHaveLength(1)
        const lastBytes = history.findLastIndex(
          (event) => event.job === job && event.copy === 'inline'
        )
        if (lastBytes >= 0) {
          expect(files?.[0].data).toEqual([lastBytes])
        } else if (
          history.some(
            (event) => event.job === job && event.copy === 'reference'
          )
        ) {
          const seq = files?.[0].attachment_ref?.seq
          expect(seq === undefined ? undefined : history[seq]).toEqual({
            job,
            copy: 'reference',
          })
        }
      }
    })
  )
})
