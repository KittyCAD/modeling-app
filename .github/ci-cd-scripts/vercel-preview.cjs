const { setTimeout: sleep } = require('node:timers/promises')

// Vercel posts a commit status before creating a Preview deployment. GitHub
// returns newest first. Never search past a pending or failed build for green.
async function preview(repos, repo, sha) {
  const { data: statuses } = await repos.listCommitStatusesForRef({
    ...repo,
    ref: sha,
    per_page: 100,
  })
  const vercel = statuses.find(
    (s) => s.context === 'Vercel' && s.creator?.login === 'vercel[bot]'
  )
  if (!vercel) {
    return {}
  }
  if (vercel.state === 'pending') {
    return { building: true }
  }
  if (vercel.state !== 'success') {
    throw new Error(`Vercel reported ${vercel.state} for ${sha}`)
  }

  const { data: deployments } = await repos.listDeployments({
    ...repo,
    sha,
    environment: 'Preview',
  })
  const deployment = deployments.find(
    (d) =>
      d.creator?.login === 'vercel[bot]' &&
      d.sha === sha &&
      d.environment === 'Preview'
  )
  if (!deployment) {
    return { building: true }
  }
  const {
    data: [status],
  } = await repos.listDeploymentStatuses({
    ...repo,
    deployment_id: deployment.id,
    per_page: 1,
  })
  // A new success can precede its deployment record by a few seconds.
  if (
    !status ||
    !status.created_at ||
    !vercel.created_at ||
    status.created_at < vercel.created_at ||
    ['pending', 'queued', 'in_progress'].includes(status.state)
  ) {
    return { building: true }
  }
  if (
    status.state !== 'success' ||
    status.creator?.login !== 'vercel[bot]' ||
    status.environment !== 'Preview'
  ) {
    throw new Error(
      `No active Vercel preview for deployment ${deployment.id}: ${status.state}`
    )
  }
  const url = status.environment_url
  if (
    !/^https:\/\/modeling-[a-z0-9]+\.vercel\.dev\.zoo\.dev\/?$/.test(url) ||
    status.target_url !== url
  ) {
    throw new Error('Unexpected Studio preview URL')
  }
  return { url }
}

module.exports = async function resolvePreview({
  github,
  context,
  wait,
  now = Date.now,
  delay = sleep,
}) {
  const { head, number } = context.payload.pull_request
  const start = now()
  for (;;) {
    const { url, building } = await preview(
      github.rest.repos,
      context.repo,
      head.sha
    )
    if (url) {
      if (wait) {
        return
      }
      const { data: pr } = await github.rest.pulls.get({
        ...context.repo,
        pull_number: number,
      })
      if (pr.head.sha !== head.sha) {
        throw new Error('The PR head changed while waiting for Vercel')
      }
      return url
    }
    if (!wait) {
      throw new Error('Preview no longer ready')
    }
    // Allow two extra minutes only for a known build. Poll once at the deadline.
    const remaining = start + (building ? 720_000 : 600_000) - now()
    if (remaining <= 0) {
      throw new Error(`Timed out waiting for Vercel preview of ${head.sha}`)
    }
    await delay(Math.min(10_000, remaining))
  }
}
