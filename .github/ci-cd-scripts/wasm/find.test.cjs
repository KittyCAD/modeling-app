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

function lookup(producer, files, commit = context.sha) {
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
  }
  return findOptimizedWasm({
    github: { rest: { actions } },
    context,
    commit,
    wait: async (ms) => {
      elapsed += ms
      assert.ok(
        elapsed <= 15 * 60_000,
        'lookup must leave time for a fresh build'
      )
    },
  })
}

test('waits for App Tests to publish the exact merge even if its other jobs are still running', async () => {
  const active = { ...run, status: 'in_progress' }
  const stale = { ...artifact, name: 'optimized-wasm-head', id: 10 }
  const hit = await lookup(active, (elapsed) =>
    elapsed ? [stale, artifact] : [stale]
  )
  assert.deepEqual(hit, { runId: 17, artifactId: 23 })
  assert.equal(await lookup(active, () => []), null)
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
  assert.deepEqual(await lookup(main, files, 'base'), {
    runId: 17,
    artifactId: 23,
  })
  assert.equal(
    await lookup({ ...main, head_branch: 'topic' }, files, 'base'),
    null
  )
  assert.equal(await lookup({ ...run, head_sha: 'base' }, files, 'base'), null)
})
