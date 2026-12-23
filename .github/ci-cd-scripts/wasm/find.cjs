const { setTimeout: sleep } = require('node:timers/promises')

// GitHub indexes PR runs by head SHA. A single head can have several test
// merges, so the published artifact must also name the exact merge commit.
// A baseline may only come from a push to main, never from another PR.
async function findOptimizedWasm({ github, context, commit, wait = sleep }) {
  const { owner, repo } = context.repo
  const repository = `${owner}/${repo}`.toLowerCase()
  const pr =
    commit === context.sha && context.eventName === 'pull_request'
      ? context.payload.pull_request
      : null
  const event = pr ? 'pull_request' : 'push'
  const head = pr ? pr.head.sha : commit
  const actions = github.rest.actions
  const name = `optimized-wasm-${commit}`

  // Only wait for the independent App Tests producer. On a cold miss, give
  // GitHub a short chance to register a simultaneous run, then build locally.
  for (let poll = 0; poll <= 45; poll++) {
    if (poll) await wait(20_000)
    const { data } = await actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: 'unit-tests.yml',
      event,
      head_sha: head,
      per_page: 10,
    })
    const run = data.workflow_runs.find(
      (item) =>
        item.path === '.github/workflows/unit-tests.yml' &&
        item.head_repository?.full_name?.toLowerCase() === repository &&
        item.event === event &&
        item.head_sha === head &&
        (pr
          ? item.pull_requests.some((p) => p.number === pr.number)
          : item.head_branch === 'main')
    )
    if (!run) {
      if (!poll && commit === context.sha) continue
      return null
    }
    const response = await actions.listWorkflowRunArtifacts({
      owner,
      repo,
      run_id: run.id,
      name,
    })
    const artifact = response.data.artifacts.find(
      (item) =>
        item.name === name &&
        !item.expired &&
        /^sha256:[0-9a-f]{64}$/.test(item.digest)
    )
    if (artifact) return { runId: run.id, artifactId: artifact.id }
    if (run.status === 'completed' || run.status === 'action_required')
      return null
  }
  return null
}

module.exports = { findOptimizedWasm }
