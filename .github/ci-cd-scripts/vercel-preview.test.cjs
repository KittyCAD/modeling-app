const assert = require('node:assert/strict')
const { test } = require('node:test')
const resolvePreview = require('./vercel-preview.cjs')

const creator = { login: 'vercel[bot]' }
const sha = 'head'
const environment = 'Preview'
const url = 'https://modeling-example12.vercel.dev.zoo.dev'
const success = {
  creator,
  state: 'success',
  created_at: '2026-12-30T11:47:44Z',
}
const deployment = { id: 42, sha, creator, environment }
const ready = { ...success, environment, environment_url: url, target_url: url }

function fixture() {
  let ms = 0
  const context = { payload: { pull_request: { number: 1, head: { sha } } } }
  const repos = {
    listCommitStatusesForRef: ({ ref }) => {
      assert.equal(ref, sha)
      return { data: [{ ...success, context: 'Vercel' }] }
    },
    listDeployments: () => ({ data: [deployment] }),
    listDeploymentStatuses: () => ({ data: [ready] }),
  }
  const pulls = { get: () => ({ data: { head: { sha } } }) }
  const now = () => ms
  const delay = (dt) => {
    ms += dt
  }
  const github = { rest: { repos, pulls } }
  const run = (wait) => resolvePreview({ github, context, wait, now, delay })
  return { repos, pulls, now, run }
}

test('polls through a late success until its deployment appears at the deadline', async () => {
  const { repos, now, run } = fixture()
  repos.listCommitStatusesForRef = () => ({
    data: [
      {
        ...success,
        context: 'Vercel',
        state: now() < 630_000 ? 'pending' : 'success',
      },
    ],
  })
  repos.listDeployments = () => ({ data: now() < 720_000 ? [] : [deployment] })
  await run(true)
  assert.equal(now(), 720_000)
  assert.equal(await run(false), url)
})

test('bounds both a missing signal and a stuck build', async () => {
  for (const pending of [false, true]) {
    const { repos, now, run } = fixture()
    repos.listCommitStatusesForRef = () => ({
      data: pending ? [{ creator, context: 'Vercel', state: 'pending' }] : [],
    })
    await assert.rejects(run(true), /Timed out/)
    assert.equal(now(), pending ? 720_000 : 600_000)
  }
})

test('a failed redeploy wins immediately over an older success', async () => {
  const { repos, now, run } = fixture()
  repos.listCommitStatusesForRef = () => ({
    data: ['failure', 'success'].map((state) => ({
      creator,
      state,
      context: 'Vercel',
    })),
  })
  await assert.rejects(run(true), /Vercel reported failure/)
  assert.equal(now(), 0)
})

test('rechecks the triggering PR head and exact deployment before the probe', async () => {
  const { repos, pulls, run } = fixture()
  await run(true)
  pulls.get = () => ({ data: { head: { sha: 'new' } } })
  await assert.rejects(run(false), /PR head changed/)
  repos.listDeployments = () => ({ data: [{ ...deployment, sha: 'other' }] })
  await assert.rejects(run(false), /no longer ready/)
})

test('never walks back to a previous green deployment status', async () => {
  for (const change of [
    { state: 'inactive' },
    { state: 'failure' },
    { environment: 'Production' },
    { creator: { login: 'other' } },
    { created_at: '2026-12-30T11:47:43Z' },
    { environment_url: `${url}.example.org`, target_url: `${url}.example.org` },
  ]) {
    const { repos, run } = fixture()
    repos.listDeploymentStatuses = () => ({
      data: [{ ...ready, ...change }, ready],
    })
    await assert.rejects(run(false), /No active|no longer ready|Unexpected/)
  }
})
