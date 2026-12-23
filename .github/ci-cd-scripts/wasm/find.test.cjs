const { test } = require('node:test')
const assert = require('node:assert/strict')
const { findOptimizedWasm } = require('./find.cjs')

const context = {
  repo: { owner: 'KittyCAD', repo: 'modeling-app' },
  eventName: 'pull_request',
  sha: 'merge',
  payload: { pull_request: { number: 42, head: { sha: 'head' } } },
}
const run = {
  id: 17,
  event: 'pull_request',
  path: '.github/workflows/unit-tests.yml',
  head_repository: { full_name: 'KittyCAD/modeling-app' },
  head_sha: 'head',
  pull_requests: [{ number: 42 }],
  status: 'completed',
}
const artifact = {
  id: 23,
  name: 'optimized-wasm-merge',
  expired: false,
  digest: 'sha256:' + 'a'.repeat(64),
}
const active = { ...run, status: 'in_progress' }
const compiler = { name: 'build-wasm / build-wasm', status: 'in_progress' }

function lookup(
  producer,
  files,
  { commit = context.sha, jobs = () => [compiler], maxWait = 15 * 60_000 } = {}
) {
  let elapsed = 0
  const actions = {
    listWorkflowRuns: async ({ workflow_id, event, head_sha }) => {
      const matches =
        workflow_id === 'unit-tests.yml' &&
        head_sha === producer.head_sha &&
        producer.event === event
      return { data: { workflow_runs: matches ? [producer] : [] } }
    },
    listWorkflowRunArtifacts: async ({ run_id }) => ({
      data: { artifacts: run_id === producer.id ? files(elapsed) : [] },
    }),
    listJobsForWorkflowRun: async ({ run_id, filter }) => ({
      data: {
        jobs:
          run_id === producer.id && filter === 'latest' ? jobs(elapsed) : [],
      },
    }),
  }
  return findOptimizedWasm({
    github: { rest: { actions } },
    context,
    commit,
    wait: async (ms) => {
      elapsed += ms
      assert.ok(elapsed <= maxWait, `still waiting after ${maxWait} ms`)
    },
  })
}

test('waits for App Tests to publish the exact merge even if its other jobs are still running', async () => {
  const stale = { ...artifact, name: 'optimized-wasm-head', id: 10 }
  const hit = await lookup(
    active,
    (elapsed) => (elapsed >= 12 * 60_000 ? [stale, artifact] : [stale]),
    {
      jobs: (elapsed) => [
        {
          name: 'build-wasm / find-optimized',
          status: 'completed',
          conclusion: 'skipped',
        },
        { name: 'npm-test-unit', status: 'completed', conclusion: 'failure' },
        ...(elapsed < 40_000 ? [] : [compiler]),
      ],
    }
  )
  assert.deepEqual(hit, { runId: 17, artifactId: 23 })
  assert.equal(await lookup(active, () => []), null)
})

test('falls back on the first poll after the compiler fails while App Tests is still running', async () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) {
    const result = await lookup(active, () => [], {
      jobs: (elapsed) => [
        elapsed ? { ...compiler, status: 'completed', conclusion } : compiler,
      ],
      maxWait: 20_000,
    })
    assert.equal(result, null)
  }
})

test('limits the wait for a compiler that never starts', async () => {
  for (const jobs of [[], [{ ...compiler, status: 'queued' }]]) {
    const result = await lookup(active, () => [], {
      jobs: () => jobs,
      maxWait: 2 * 60_000,
    })
    assert.equal(result, null)
  }
})

test('allows one final poll for a successful compiler to publish its bundle', async () => {
  const options = {
    jobs: () => [{ ...compiler, status: 'completed', conclusion: 'success' }],
    maxWait: 20_000,
  }
  const hit = await lookup(
    active,
    (elapsed) => (elapsed ? [artifact] : []),
    options
  )
  assert.deepEqual(hit, { runId: 17, artifactId: 23 })
  assert.equal(await lookup(active, () => [], options), null)
})

test('ignores a different PR, repository, workflow, expired artifact or old merge', async () => {
  for (const change of [
    { head_repository: { full_name: 'fork/modeling-app' } },
    { pull_requests: [{ number: 88 }] },
    { path: '.github/workflows/static-analysis.yml' },
    { head_sha: 'previous' },
  ]) {
    assert.equal(await lookup({ ...run, ...change }, () => [artifact]), null)
  }
  for (const change of [
    { expired: true },
    { name: 'optimized-wasm-other' },
    { digest: null },
  ]) {
    assert.equal(await lookup(run, () => [{ ...artifact, ...change }]), null)
  }
})

test('only a main push for the exact baseline can supply the other side', async () => {
  const main = { ...run, event: 'push', head_branch: 'main', head_sha: 'base' }
  const files = () => [{ ...artifact, name: 'optimized-wasm-base' }]
  assert.deepEqual(await lookup(main, files, { commit: 'base' }), {
    runId: 17,
    artifactId: 23,
  })
  assert.equal(
    await lookup({ ...main, head_branch: 'topic' }, files, { commit: 'base' }),
    null
  )
  assert.equal(
    await lookup({ ...run, head_sha: 'base' }, files, { commit: 'base' }),
    null
  )
})
