// GitHub indexes PR runs by head SHA. A single head can have several test
// merges. Match App Tests' run-name before interpreting any compiler failure.
async function findOptimizedWasm({ github, context }) {
  const { owner, repo } = context.repo
  const repository = (owner + '/' + repo).toLowerCase()
  const pr = context.payload.pull_request
  if (
    context.eventName !== 'pull_request' ||
    pr?.head.repo.full_name.toLowerCase() !== repository
  )
    return null
  const actions = github.rest.actions
  const name = 'prepared-wasm'
  const { data: runs } = await actions.listWorkflowRuns({
    owner,
    repo,
    workflow_id: 'unit-tests.yml',
    event: 'pull_request',
    head_sha: pr.head.sha,
    per_page: 10,
  })
  const run = runs.workflow_runs.find(
    (item) =>
      item.path === '.github/workflows/unit-tests.yml' &&
      item.head_repository?.full_name?.toLowerCase() === repository &&
      item.event === 'pull_request' &&
      item.head_sha === pr.head.sha &&
      item.display_title === `PR #${pr.number} at ${context.sha}` &&
      item.pull_requests.some((p) => p.number === pr.number)
  )
  if (!run) return null

  // Never join the queue for an unfinished producer, or trust files from
  // a previous attempt while GitHub is rerunning this workflow.
  const { data } = await actions.listJobsForWorkflowRunAttempt({
    owner,
    repo,
    run_id: run.id,
    attempt_number: run.run_attempt,
    per_page: 100,
  })
  const compiler = data.jobs.find(
    (job) => job.name === 'build-wasm / build-wasm'
  )
  if (compiler?.status !== 'completed') return null
  if (compiler.conclusion !== 'success') {
    throw new Error(
      `App Tests compiler in run ${run.id} ended with ${compiler.conclusion}`
    )
  }

  const response = await actions.listWorkflowRunArtifacts({
    owner,
    repo,
    run_id: run.id,
    name,
  })
  const files = response.data.artifacts.filter(
    (item) => item.name === name && !item.expired
  )
  if (!files.length) return null
  const [artifact] = files
  if (files.length !== 1 || !/^sha256:[0-9a-f]{64}$/.test(artifact.digest)) {
    throw new Error('Ambiguous optimized Wasm bundle or missing digest')
  }
  if (!(Date.parse(artifact.created_at) >= Date.parse(compiler.started_at)))
    return null
  return { runId: run.id, attempt: run.run_attempt, artifactId: artifact.id }
}

module.exports = { findOptimizedWasm }
