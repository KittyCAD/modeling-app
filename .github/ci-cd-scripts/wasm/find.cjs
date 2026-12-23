const { setTimeout: sleep } = require('node:timers/promises')

const POLL_MS = 20_000
const STARTUP_MS = 2 * 60_000
const MAX_WAIT_MS = 15 * 60_000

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

  async function findRun() {
    const { data } = await actions.listWorkflowRuns({
      owner,
      repo,
      workflow_id: 'unit-tests.yml',
      event,
      head_sha: head,
      per_page: 10,
    })
    return data.workflow_runs.find(
      (item) =>
        item.path === '.github/workflows/unit-tests.yml' &&
        item.head_repository?.full_name?.toLowerCase() === repository &&
        item.event === event &&
        item.head_sha === head &&
        (pr
          ? item.pull_requests.some((p) => p.number === pr.number)
          : item.head_branch === 'main')
    )
  }

  // Resolve the run once. Only simultaneous builds need a registration grace
  // period. A missing historical baseline can start compiling immediately.
  let run
  let finalPoll = false
  for (let elapsed = 0; elapsed <= MAX_WAIT_MS; elapsed += POLL_MS) {
    if (elapsed) await wait(POLL_MS)
    run ??= await findRun()
    if (!run) {
      if (!elapsed && commit === context.sha) continue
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
    if (
      finalPoll ||
      run.status === 'completed' ||
      run.status === 'action_required'
    )
      return null

    // App Tests can keep running long after the compiler exits. Ignore its
    // other jobs, especially the deliberately skipped find-optimized job.
    const { data } = await actions.listJobsForWorkflowRun({
      owner,
      repo,
      run_id: run.id,
      filter: 'latest',
      per_page: 100,
    })
    const compiler = data.jobs.find(
      (job) => job.name === 'build-wasm / build-wasm'
    )
    if (compiler?.status === 'completed') {
      if (compiler.conclusion !== 'success') {
        console.info(`App Tests Wasm build ended with ${compiler.conclusion}`)
        return null
      }
      // The upload can finish between the artifact and job requests.
      finalPoll = true
    } else if (compiler?.status !== 'in_progress' && elapsed >= STARTUP_MS) {
      console.info('App Tests Wasm build did not start within two minutes')
      return null
    }
  }
  return null
}

module.exports = { findOptimizedWasm }
