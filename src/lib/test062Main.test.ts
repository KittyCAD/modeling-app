import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { app, ipcMain } from 'electron'
import { startTest062Trace } from '@src/lib/test062Main'

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), {
    getAppMetrics: () => [
      {
        pid: 9,
        type: 'Tab',
        cpu: { percentCPUUsage: 12 },
        memory: { workingSetSize: 500 },
      },
    ],
  }),
  ipcMain: new EventEmitter(),
}))

it('keeps renderer milestones on disk and samples from main after renderer loss', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'test062-'))
  vi.useFakeTimers()
  try {
    startTest062Trace(dir)
    const sender = Object.assign(new EventEmitter(), {
      id: 2,
      getOSProcessId: () => 9,
    })
    app.emit('web-contents-created', {}, sender)
    app.emit('ready')
    const run = crypto.randomUUID()
    ipcMain.emit(
      'test062:trace',
      { sender },
      'glb.settle',
      {
        run,
        status: 'failed',
        stage: 'parse',
        reason: 'allocation',
        generation: 8,
        load: 'SECRET',
        message: 'SECRET',
      },
      Date.now()
    )
    sender.emit('render-process-gone', {}, { reason: 'oom' })
    vi.advanceTimersByTime(5000)
    app.emit('will-quit')
    const text = readFileSync(path.join(dir, 'trace.jsonl'), 'utf8')
    expect(text).not.toContain('SECRET')
    const rows = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(rows.map((r) => r.event)).toEqual([
      'main.start',
      'glb.settle',
      'renderer.gone',
      'process.sample',
      'main.quit',
    ])
    expect(rows[1]).toMatchObject({
      run,
      status: 'failed',
      stage: 'parse',
      reason: 'allocation',
      generation: 8,
      pid: 9,
    })
    expect(rows[3].processes[0]).toMatchObject({ pid: 9, workingSetKiB: 500 })
    expect(new Set(rows.map((r) => r.session)).size).toBe(1)
  } finally {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  }
})
