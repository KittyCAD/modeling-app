export class MeshPool {
  #size
  #createWorker
  #slots = new Set()
  #queue = []
  #disposed = false

  constructor(size, createWorker) {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError('Mesh pool size must be a positive integer')
    }
    this.#size = size
    this.#createWorker = createWorker
  }

  run(input, transfer = [], signal) {
    if (this.#disposed) return Promise.reject(new Error('Mesh pool disposed'))
    if (signal?.aborted) return Promise.reject(signal.reason)

    return new Promise((resolve, reject) => {
      const job = { input, transfer, signal, resolve, reject, slot: null }
      const abort = () => {
        if (job.slot) {
          this.#removeSlot(job.slot)
        } else {
          this.#queue.splice(this.#queue.indexOf(job), 1)
          job.cleanup()
        }
        reject(signal.reason)
        this.#dispatch()
      }
      job.cleanup = () => signal?.removeEventListener('abort', abort)
      signal?.addEventListener('abort', abort, { once: true })
      this.#queue.push(job)
      this.#dispatch()
    })
  }

  #newSlot() {
    const worker = this.#createWorker()
    const slot = { worker, job: null }
    worker.onmessage = ({ data }) => {
      if (!slot.job) return
      const job = this.#takeJob(slot)
      if (typeof data.error === 'string') {
        job.reject(new Error(data.error))
      } else {
        job.resolve(data.result)
      }
      this.#dispatch()
    }
    const fail = (error) => {
      const job = this.#removeSlot(slot)
      job?.reject(error)
      this.#dispatch()
    }
    worker.onerror = (event) => {
      fail(event.error ?? new Error(event.message || 'Mesh worker failed'))
    }
    worker.onmessageerror = () => {
      fail(new Error('Could not deserialize mesh worker message'))
    }
    this.#slots.add(slot)
    return slot
  }

  #takeJob(slot) {
    const job = slot.job
    slot.job = null
    if (job) {
      job.slot = null
      job.cleanup()
    }
    return job
  }

  #removeSlot(slot) {
    const job = this.#takeJob(slot)
    this.#slots.delete(slot)
    slot.worker.onmessage = null
    slot.worker.onerror = null
    slot.worker.onmessageerror = null
    slot.worker.terminate()
    return job
  }

  #dispatch() {
    while (this.#queue.length) {
      const job = this.#queue[0]
      if (job.signal?.aborted) {
        this.#queue.shift()
        job.cleanup()
        job.reject(job.signal.reason)
        continue
      }

      let slot = Array.from(this.#slots).find((workerSlot) => !workerSlot.job)
      if (!slot && this.#slots.size === this.#size) return

      this.#queue.shift()
      try {
        slot ??= this.#newSlot()
        slot.job = job
        job.slot = slot
        slot.worker.postMessage(job.input, job.transfer)
      } catch (error) {
        if (slot) {
          this.#removeSlot(slot)
        } else {
          job.cleanup()
        }
        job.reject(error)
      }
    }
  }

  dispose() {
    this.#disposed = true
    const error = new Error('Mesh pool disposed')
    for (const job of this.#queue.splice(0)) {
      job.cleanup()
      job.reject(error)
    }
    for (const slot of this.#slots) {
      this.#removeSlot(slot)?.reject(error)
    }
  }
}
