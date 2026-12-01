import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { app, ipcMain } from 'electron'
import { traceRecord } from '@src/lib/test062Trace'

export function startTest062Trace(dir = path.join(homedir(), '.zoo-test062')) {
  const session = randomUUID()
  const file = path.join(dir, 'trace.jsonl')
  let failed = false
  function write(record: object) {
    if (failed) return
    try {
      appendFileSync(
        file,
        JSON.stringify({ time: new Date().toISOString(), session, ...record }) +
          '\n',
        { mode: 0o600 }
      )
    } catch {
      failed = true
      console.error('Cannot append TEST062 trace:', file)
    }
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  } catch {
    console.error('Cannot create TEST062 trace directory:', dir)
    return
  }
  write({ event: 'main.start', pid: process.pid })
  ipcMain.on('test062:trace', ({ sender }, event, fields, rendererMs) => {
    const record = traceRecord(event, fields, rendererMs)
    if (record)
      write({ ...record, webContents: sender.id, pid: sender.getOSProcessId() })
  })
  app.on('web-contents-created', (_, contents) => {
    contents.on('unresponsive', () =>
      write({ event: 'unresponsive', webContents: contents.id })
    )
    contents.on('responsive', () =>
      write({ event: 'responsive', webContents: contents.id })
    )
    contents.on('render-process-gone', (_, { reason }) =>
      write({ event: 'renderer.gone', webContents: contents.id, reason })
    )
  })
  app.once('ready', () => {
    const timer = setInterval(() => {
      const processes = app
        .getAppMetrics()
        .map(({ pid, type, memory, cpu }) => ({
          pid,
          type,
          workingSetKiB: memory.workingSetSize,
          cpuPercent: cpu.percentCPUUsage,
        }))
      write({ event: 'process.sample', processes })
    }, 5000)
    app.once('will-quit', () => {
      clearInterval(timer)
      write({ event: 'main.quit' })
    })
  })
}
