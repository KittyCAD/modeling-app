import { signal } from '@preact/signals-core'
import { describe, expect, it } from 'vitest'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import { createExecutionLogs } from '@src/lib/kcl/logs/model'

function modelingExecution() {
  return signal<KclViewExecutionState>({ running: false, stale: false })
}

describe('Logs for a KCL document', () => {
  it('keeps the last failure when switching views and clears it on the next run', () => {
    const logs = createExecutionLogs()
    const editor = {} as Editor
    const first = modelingExecution()
    const stop = logs.track(editor, first)

    first.value = { running: true, stale: false }
    first.value = {
      running: false,
      stale: false,
      error: new Error('Broken KCL'),
    }
    stop()

    expect(logs.messages(editor).value).toEqual(['Broken KCL'])
    expect(logs.messages({} as Editor).value).toEqual([])
    const second = modelingExecution()
    const stopSecond = logs.track(editor, second)
    expect(logs.messages(editor).value).toEqual(['Broken KCL'])

    second.value = { running: true, stale: false }
    expect(logs.messages(editor).value).toEqual([])
    stopSecond()
  })

  it('ignores an older Modeling execution that finishes after a newer run', () => {
    const logs = createExecutionLogs()
    const editor = {} as Editor
    const first = modelingExecution()
    const second = modelingExecution()
    const stopFirst = logs.track(editor, first)
    const stopSecond = logs.track(editor, second)

    first.value = { running: true, stale: false }
    second.value = { running: true, stale: false }
    second.value = {
      running: false,
      stale: false,
      error: new Error('Missing import'),
    }
    first.value = {
      running: false,
      stale: false,
      error: new Error('Old failure'),
    }

    expect(logs.messages(editor).value).toEqual(['Missing import'])
    stopFirst()
    stopSecond()
  })
})
