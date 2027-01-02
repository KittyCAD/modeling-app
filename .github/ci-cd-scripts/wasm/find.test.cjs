const { test } = require('node:test')
const assert = require('node:assert/strict')
const { findOptimizedWasm } = require('./find.cjs')

const context = {
  repo: { owner: 'KittyCAD', repo: 'modeling-app' },
  eventName: 'pull_request',
  sha: 'merge',
  payload: {
    pull_request: {
      number: 42,
      head: { sha: 'head', repo: { full_name: 'KittyCAD/modeling-app' } },
    },
  },
}
const run = {
  id: 17,
  display_title: 'PR #42 at merge',
  run_attempt: 2,
  event: 'pull_request',
  path: '.github/workflows/unit-tests.yml',
  head_repository: { full_name: 'KittyCAD/modeling-app' },
  head_sha: 'head',
  pull_requests: [{ number: 42 }],
  status: 'completed',
}
const artifact = {
  id: 23,
  created_at: '2026-12-19T10:01:00Z',
  name: 'prepared-wasm',
  expired: false,
  digest: 'sha256:' + 'a'.repeat(64),
}
const active = { ...run, status: 'in_progress' }
const compiler = {
  name: 'build-wasm / build-wasm',
  started_at: '2026-12-19T10:00:00Z',
  status: 'completed',
  conclusion: 'success',
}

function lookup(
  producer,
  artifacts,
  { jobs = [compiler], otherRuns = [] } = {}
) {
  const calls = new Set()
  function once(name) {
    assert.ok(!calls.has(name), 'unexpected repeated request for ' + name)
    calls.add(name)
  }
  const actions = {
    listWorkflowRuns: async ({ workflow_id, event, head_sha }) => {
      once('run')
      assert.equal(workflow_id, 'unit-tests.yml')
      const match = event === producer.event && head_sha === producer.head_sha
      return { data: { workflow_runs: match ? [...otherRuns, producer] : [] } }
    },
    listJobsForWorkflowRunAttempt: async ({ run_id, attempt_number }) => {
      once('jobs')
      assert.equal(run_id, 17)
      assert.equal(attempt_number, 2)
      return { data: { jobs } }
    },
    listWorkflowRunArtifacts: async ({ run_id }) => {
      once('artifacts')
      assert.equal(run_id, 17)
      return { data: { artifacts } }
    },
  }
  return findOptimizedWasm({ github: { rest: { actions } }, context })
}

test('a completed compiler is enough even with unrelated jobs still running', async () => {
  assert.deepEqual(
    await lookup(
      active,
      [{ ...artifact, name: 'optimized-wasm-head' }, artifact],
      { jobs: [{ name: 'other', status: 'in_progress' }, compiler] }
    ),
    { runId: 17, attempt: 2, artifactId: 23 }
  )
})

test('build immediately on absent, queued or unfinished compiler, even with an artifact', async () => {
  for (const jobs of [
    [],
    [{ ...compiler, status: 'queued' }],
    [{ ...compiler, status: 'in_progress' }],
  ]) {
    assert.equal(await lookup(active, [artifact], { jobs }), null)
  }
  assert.equal(await lookup(active, []), null)
})

test('a failed producer or unverifiable upload cannot pass as a cache miss', async () => {
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) {
    await assert.rejects(
      lookup(active, [artifact], { jobs: [{ ...compiler, conclusion }] }),
      /compiler/
    )
  }
  await assert.rejects(lookup(run, [{ ...artifact, digest: null }]), /digest/)
  await assert.rejects(lookup(run, [artifact, artifact]), /Ambiguous/)
})

test('a failed compiler for another test merge of this head is unrelated', async () => {
  const stale = { ...run, display_title: 'PR #42 at other-merge' }
  const failed = { ...compiler, conclusion: 'failure' }
  assert.equal(await lookup(stale, [], { jobs: [failed] }), null)
  // The wrong run must not hide an exact match later in the same page.
  const otherRuns = [{ ...stale, id: 18 }]
  assert.deepEqual(await lookup(run, [artifact], { otherRuns }), {
    runId: 17,
    attempt: 2,
    artifactId: 23,
  })
  await assert.rejects(
    lookup(run, [], { otherRuns, jobs: [failed] }),
    /compiler/
  )
})

test('ignore foreign or stale workflow, head, merge, attempt and PR artifacts', async () => {
  for (const change of [
    { head_repository: { full_name: 'fork/modeling-app' } },
    { pull_requests: [{ number: 88 }] },
    { path: '.github/workflows/static-analysis.yml' },
    { head_sha: 'old' },
  ]) {
    assert.equal(await lookup({ ...run, ...change }, [artifact]), null)
  }
  for (const change of [
    { expired: true },
    { name: 'optimized-wasm-old' },
    { created_at: '2026-12-19T09:00:00Z' },
  ]) {
    assert.equal(await lookup(run, [{ ...artifact, ...change }]), null)
  }
})

test('never resolve a comparison baseline, push or fork', async () => {
  const main = { ...run, event: 'push', head_branch: 'main', head_sha: 'base' }
  assert.equal(await lookup(main, [artifact]), null)
  assert.equal(
    await lookup({ ...main, head_branch: 'topic' }, [artifact]),
    null
  )
  assert.equal(await lookup({ ...run, head_sha: 'base' }, [artifact]), null)
  for (const change of [
    { eventName: 'push' },
    {
      payload: { pull_request: { head: { repo: { full_name: 'fork/app' } } } },
    },
  ]) {
    assert.equal(
      await findOptimizedWasm({ context: { ...context, ...change } }),
      null
    )
  }
})
