import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replaceHandleText } from './handles.ts'

test('the browser backing leaves a file changed on disk untouched', async () => {
  let onDisk = 'external change'
  let staged: string | undefined
  const handle = {
    async getFile() { return new File([onDisk], 'sample.kcl') },
    async createWritable() {
      return {
        async write(text: string) { staged = text },
        async close() { if (staged !== undefined) onDisk = staged },
        async abort() { staged = undefined },
      }
    },
  } as FileSystemFileHandle

  const signal = new AbortController().signal
  await assert.rejects(replaceHandleText(handle, 'old contents', 'edited', signal), /changed on disk/)
  assert.equal(onDisk, 'external change')
  await replaceHandleText(handle, 'external change', 'edited', signal)
  assert.equal(onDisk, 'edited')
})
