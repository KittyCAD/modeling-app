import type {
  Output,
  SliceInput,
  SliceMessage,
} from '@src/lib/printing/slicing'

export function runSlice(
  input: SliceInput,
  signal: AbortSignal,
  progress: (stage: string) => void
): Promise<Output> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./orca.worker.ts', import.meta.url), {
      type: 'module',
      name: 'OrcaSlicer',
    })
    let closed = false
    const timer = window.setTimeout(
      () =>
        fail(
          new Error('Slicing timed out. Try a simpler part or coarser layers.')
        ),
      240_000
    )
    function close() {
      closed = true
      signal.removeEventListener('abort', abort)
      window.clearTimeout(timer)
      worker.terminate()
    }
    function fail(error: unknown) {
      if (closed) return
      close()
      reject(error)
    }
    function abort() {
      fail(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = () =>
      fail(
        new Error('OrcaSlicer stopped. Try a smaller part or refresh Studio.')
      )
    worker.onmessageerror = () =>
      fail(new Error('Cannot read the sliced plate. Try again.'))
    worker.onmessage = ({ data }: MessageEvent<SliceMessage>) => {
      if (closed) return
      // The native bridge posts its own progress events during synchronous slicing.
      if (data.type === 'SLICE_PROGRESS') {
        if (data.percent >= 0 && data.percent < 100)
          progress(data.percent + '% · ' + data.stage)
      } else if (data.type === 'progress') progress(data.stage)
      else if (data.type === 'error') fail(new Error(data.message))
      else if (data.type === 'done') {
        close()
        resolve(data.output)
      }
    }
    // Transfer a copy. The STL still belongs to the Studio preview and downloader.
    try {
      const stl = new Uint8Array(input.stl)
      const additional = input.additional?.map((part) => ({
        ...part,
        stl: new Uint8Array(part.stl),
      }))
      worker.postMessage({ ...input, stl, additional }, [
        stl.buffer,
        ...(additional ?? []).map((part) => part.stl.buffer),
      ])
    } catch (error) {
      fail(error)
    }
  })
}
