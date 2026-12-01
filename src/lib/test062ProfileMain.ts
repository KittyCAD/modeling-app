import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { ipcMain, type WebContents } from 'electron'
import type { Profiler } from 'node:inspector'
import { profilePhases, type Phase } from '@src/lib/test062Profile'

export function installPostWasmProfiler(
  dir = path.join(homedir(), '.zoo-test062', 'profiles')
) {
  let remaining = 4
  let busy = false
  let current:
    | {
        sender: WebContents
        run: string
        pid: number
        startedAt: string
        points: { phase: Phase; elapsedMs: number; count?: number }[]
        timer: ReturnType<typeof setTimeout>
      }
    | undefined
  async function finish(reason: string) {
    const capture = current
    if (!capture) return
    current = undefined
    clearTimeout(capture.timer)
    const { sender, run, points } = capture
    sender.removeListener('render-process-gone', rendererGone)
    sender.removeListener('destroyed', rendererGone)
    try {
      const { profile }: { profile: Profiler.Profile } =
        await sender.debugger.sendCommand('Profiler.stop')
      // Keep stack topology and code locations, never full URLs or script text.
      const nodes = profile.nodes.map(
        ({ id, callFrame, children, hitCount }) => {
          const { scriptId, lineNumber, columnNumber, functionName } = callFrame
          return {
            id,
            children,
            hitCount,
            callFrame: {
              scriptId,
              lineNumber,
              columnNumber,
              url: '',
              functionName: /^(?:[\w .$():<>#-]*|wasm-function\[\d+\])$/.test(
                functionName
              )
                ? functionName.slice(0, 160)
                : '[anonymous]',
            },
          }
        }
      )
      const data = JSON.stringify({
        nodes,
        startTime: profile.startTime,
        endTime: profile.endTime,
        samples: profile.samples,
        timeDeltas: profile.timeDeltas,
      })
      await mkdir(dir, { recursive: true, mode: 0o700 })
      if (data.length > 8_000_000) reason = 'size-limit'
      else
        await writeFile(path.join(dir, `${run}.cpuprofile`), data, {
          mode: 0o600,
          flag: 'wx',
        })
    } catch {
      reason = reason === 'renderer-gone' ? reason : 'profile-unavailable'
      console.warn('TEST062 CPU profile unavailable:', run)
    }
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(
        path.join(dir, `${run}.json`),
        JSON.stringify(
          {
            run,
            reason,
            pid: capture.pid,
            startedAt: capture.startedAt,
            points,
            samplingIntervalUs: 4000,
          },
          null,
          2
        ),
        { mode: 0o600, flag: 'wx' }
      )
    } catch {
      console.warn('TEST062 phase timestamps unavailable:', run)
    } finally {
      if (!sender.isDestroyed() && sender.debugger.isAttached())
        sender.debugger.detach()
      busy = false
    }
  }
  function rendererGone() {
    void finish('renderer-gone')
  }
  ipcMain.handle(
    'test062:profile-start',
    async ({ sender, senderFrame }, run) => {
      if (
        busy ||
        !remaining ||
        senderFrame !== sender.mainFrame ||
        typeof run !== 'string' ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(run) ||
        sender.debugger.isAttached()
      )
        return false
      busy = true
      remaining--
      let attached = false
      try {
        sender.debugger.attach()
        attached = true
        await sender.debugger.sendCommand('Profiler.enable')
        await sender.debugger.sendCommand('Profiler.setSamplingInterval', {
          interval: 4000,
        })
        await sender.debugger.sendCommand('Profiler.start')
        current = {
          sender,
          run,
          pid: sender.getOSProcessId(),
          startedAt: new Date().toISOString(),
          points: [],
          timer: setTimeout(() => void finish('timeout'), 90000),
        }
        sender.once('render-process-gone', rendererGone)
        sender.once('destroyed', rendererGone)
        return true
      } catch {
        if (attached && !sender.isDestroyed() && sender.debugger.isAttached())
          sender.debugger.detach()
        busy = false
        console.warn('TEST062 CPU profiler could not start:', run)
        return false
      }
    }
  )
  ipcMain.on(
    'test062:profile-point',
    ({ sender }, run, phase, elapsedMs, count) => {
      if (
        current &&
        current.run === run &&
        current.sender === sender &&
        current.points.length < 32 &&
        profilePhases.includes(phase) &&
        Number.isFinite(elapsedMs)
      )
        current.points.push({
          phase,
          elapsedMs,
          count: Number.isSafeInteger(count) && count >= 0 ? count : undefined,
        })
    }
  )
  ipcMain.handle('test062:profile-stop', ({ sender }, run) => {
    if (current && current.run === run && current.sender === sender)
      return finish('stopped')
  })
}
