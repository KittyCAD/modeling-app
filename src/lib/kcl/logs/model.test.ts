import { batch, signal } from '@preact/signals-core'
import { describe, expect, it } from 'vitest'
import type { Editor } from '@src/lib/editors/registry/contract'
import { createExecutionLogs } from '@src/lib/kcl/logs/model'

function modelingExecution() {
  const executing = signal(false)
  const logs = signal<string[]>([])
  return {
    source: signal({ executing, logs }),
    start: () =>
      batch(() => {
        logs.value = []
        executing.value = true
      }),
    finish: (messages: string[]) =>
      batch(() => {
        logs.value = messages
        executing.value = false
      }),
  }
}

describe('Logs for a KCL document', () => {
  it('keeps execution logs when switching views and clears them on the next run', () => {
    const logs = createExecutionLogs()
    const editor = {} as Editor
    const first = modelingExecution()
    const stop = logs.track(editor, first.source)

    first.start()
    first.finish(['Unexpected engine response'])
    stop()

    expect(logs.messages(editor).value).toEqual(['Unexpected engine response'])
    expect(logs.messages({} as Editor).value).toEqual([])
    const second = modelingExecution()
    const stopSecond = logs.track(editor, second.source)
    expect(logs.messages(editor).value).toEqual(['Unexpected engine response'])

    second.start()
    expect(logs.messages(editor).value).toEqual([])
    stopSecond()
  })

  it('ignores logs from an older Modeling execution that finishes after a newer run', () => {
    const logs = createExecutionLogs()
    const editor = {} as Editor
    const first = modelingExecution()
    const second = modelingExecution()
    const stopFirst = logs.track(editor, first.source)
    const stopSecond = logs.track(editor, second.source)

    first.start()
    second.start()
    second.finish(['Unexpected engine response'])
    first.finish(['Old response'])

    expect(logs.messages(editor).value).toEqual(['Unexpected engine response'])
    stopFirst()
    stopSecond()
  })
})
