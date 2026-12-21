import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MeshPool } from './mesh-pool.js'

class FakeWorker {
  posts = []
  terminated = false

  postMessage(input, transfer) {
    assert.equal(this.terminated, false)
    this.posts.push({ input, transfer })
  }

  reply(data) {
    this.onmessage?.({ data })
  }

  terminate() {
    this.terminated = true
  }
}

function createPool(size) {
  const workers = []
  const pool = new MeshPool(size, () => {
    const worker = new FakeWorker()
    workers.push(worker)
    return worker
  })
  return { pool, workers }
}

test('lazily starts workers up to the limit and reuses the next available worker', async (t) => {
  const { pool, workers } = createPool(2)
  t.after(() => pool.dispose())
  assert.equal(workers.length, 0)

  const transfer = [new ArrayBuffer(4)]
  const first = pool.run('first', transfer)
  const second = pool.run('second')
  const third = pool.run('third')
  assert.equal(workers.length, 2)
  assert.deepEqual(workers[0].posts, [{ input: 'first', transfer }])
  assert.equal(workers[1].posts[0].input, 'second')

  workers[1].reply({ result: 2 })
  assert.equal(workers[1].posts[1].input, 'third')
  workers[1].reply({ result: 3 })
  workers[0].reply({ result: 1 })
  assert.deepEqual(await Promise.all([first, second, third]), [1, 2, 3])
})

test('skips aborted queued jobs and replaces an aborted active worker', async (t) => {
  const { pool, workers } = createPool(1)
  t.after(() => pool.dispose())
  const active = new AbortController()
  const queued = new AbortController()
  const preAborted = AbortSignal.abort(new Error('already aborted'))

  const first = assert.rejects(
    pool.run('active', [], active.signal),
    /stop active/
  )
  const staleMessage = workers[0].onmessage
  const second = assert.rejects(
    pool.run('queued', [], queued.signal),
    /stop queued/
  )
  const third = pool.run('next')
  await assert.rejects(
    pool.run('pre-aborted', [], preAborted),
    /already aborted/
  )
  queued.abort(new Error('stop queued'))
  assert.equal(workers[0].terminated, false)
  active.abort(new Error('stop active'))

  assert.equal(workers[0].terminated, true)
  assert.deepEqual(workers[1].posts, [{ input: 'next', transfer: [] }])
  staleMessage({ data: { result: 'stale' } })
  workers[1].reply({ result: 'next result' })
  assert.equal(await third, 'next result')
  await Promise.all([first, second])
})

test('reuses workers after job errors and replaces workers after transport errors', async (t) => {
  const { pool, workers } = createPool(1)
  t.after(() => pool.dispose())
  const first = assert.rejects(pool.run('job error'), /bad mesh/)
  workers[0].reply({ error: 'bad mesh' })

  const second = assert.rejects(pool.run('worker error'), /worker crashed/)
  const third = assert.rejects(pool.run('message error'), /deserialize/)
  assert.equal(workers.length, 1)
  workers[0].onerror({ message: 'worker crashed' })
  assert.equal(workers[0].terminated, true)
  workers[1].onmessageerror()
  assert.equal(workers[1].terminated, true)

  const fourth = pool.run('success')
  workers[2].reply({ result: true })
  assert.equal(await fourth, true)
  await Promise.all([first, second, third])
})

test('canceling a shared signal skips all queued jobs in the batch', async (t) => {
  const { pool, workers } = createPool(2)
  t.after(() => pool.dispose())
  const batch = new AbortController()
  const canceled = Array.from({ length: 5 }, (_, index) =>
    assert.rejects(pool.run(index, [], batch.signal), /batch canceled/)
  )
  const next = pool.run('next batch')

  assert.equal(workers.length, 2)
  batch.abort(new Error('batch canceled'))
  assert.equal(workers.length, 3)
  assert.equal(workers[0].terminated, true)
  assert.equal(workers[1].terminated, true)
  assert.deepEqual(workers[2].posts, [{ input: 'next batch', transfer: [] }])

  workers[2].reply({ result: 'next result' })
  assert.equal(await next, 'next result')
  await Promise.all(canceled)
})

test('dispose terminates workers and rejects active, queued, and future work', async () => {
  const { pool, workers } = createPool(1)
  const first = assert.rejects(pool.run('active'), /pool disposed/)
  const second = assert.rejects(pool.run('queued'), /pool disposed/)
  pool.dispose()
  pool.dispose()
  assert.equal(workers.length, 1)
  assert.equal(workers[0].terminated, true)
  await assert.rejects(pool.run('after dispose'), /pool disposed/)
  await Promise.all([first, second])
})
