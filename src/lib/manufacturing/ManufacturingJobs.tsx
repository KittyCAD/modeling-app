import {
  type GlobalAreaProps,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { JobFormView } from '@src/lib/manufacturing/FactoryArea'
import type { FactoryCustomerJobDetail, SubmittedPart } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { apiProjectLibraryId } from '@src/lib/cloudProjects/apiProjectLibraries'
import { UNASSIGNED_ORG_LIBRARY_ID } from '@src/lib/cloudProjects/projectLibraryChange'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import {
  type FactoryAccount,
  type FactoryDraft,
  hasSubmissionChanges,
  type RecentJob,
  summary,
} from '@src/lib/manufacturing/account'
import { submittedModels } from '@src/lib/manufacturing/api'
import {
  DiscardActions,
  discardCopy,
} from '@src/lib/manufacturing/DiscardActions'
import {
  PartRevisionCard,
  RevisionFields,
  RemovedParts,
} from '@src/lib/manufacturing/PartRevisionCard'
import { partExtension } from '@src/lib/manufacturing/part'
import { cloudProjectLabel } from '@src/lib/manufacturing/project'
import { revisionFor } from '@src/lib/manufacturing/draft'
import {
  JobStatus,
  Manufacturing,
  jobTimestamp,
} from '@src/lib/manufacturing/JobsList'
import { Portal } from '@src/lib/manufacturing/Portal'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
} from '@src/lib/projectLibraries'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import {
  selectedTab,
  selectedProject,
  workspaceIdFromSearch,
  newWorkspaceTabHistory,
  projectWorkspaceHref,
} from '@src/lib/workspaces/tabs'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import { routerService } from '@src/registry/contracts/router'
import { Fragment, useEffect, useState } from 'react'
import { validate } from 'uuid'
import styles from './Factory.module.css'

function JobDate({ value }: { value?: string }) {
  if (!value) return null
  const timestamp = jobTimestamp(Date.parse(value))
  if (!timestamp) return null
  return <time dateTime={value}>{timestamp.text}</time>
}

function JobSummary({ job }: { job: RecentJob }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <strong title={job.id} className="truncate font-medium">
        {job.title}
      </strong>
      <JobStatus job={job} />
    </div>
  )
}

function CloudProject({
  job,
  details = false,
}: {
  job: RecentJob
  details?: boolean
}) {
  useSignals()
  const { registry } = useApp()
  const id = job.projectId
  if (!id) return null
  const tabs = registry.optional(workspaceTabsService)
  const current = tabs && selectedProject(tabs)
  const alreadyOpen = current?.storage?.projectId === id && !current.version
  const cloud = registry.optional(cloudStorageService)
  const project = cloud?.projects.value.find((p) => p.id === id)
  const unavailable =
    !project && cloud && cloud.projectListStatus.value !== 'unloaded'
  const libraryId = project?.library_id
    ? apiProjectLibraryId(project.library_id)
    : project?.access?.scope === 'organization'
      ? UNASSIGNED_ORG_LIBRARY_ID
      : project?.access?.scope === 'personal'
        ? PERSONAL_CLOUD_PROJECT_LIBRARY_ID
        : undefined
  const library = registry
    .observe(projectLibraryTypesFacet)
    .value.get(CLOUD_PROJECT_LIBRARY_TYPE)
    ?.libraries?.find((l) => l.id === libraryId && !l.hiddenByDefault)
  const models =
    job.submitted?.file ??
    (job.partCount
      ? job.partCount + (job.partCount === 1 ? ' part' : ' parts')
      : undefined)
  const latest = project?.revision?.toString()
  const versions = job.submitted?.versions
  const label = [library?.title, models].filter(Boolean).join(' · ')
  if (!details && !label && alreadyOpen) return null
  return (
    <div className={styles.project}>
      {details && (
        <div className="flex min-w-0 items-center gap-1.5">
          <CustomIcon
            name="cloud"
            aria-hidden
            className="h-4 w-4 shrink-0 text-2"
          />
          <strong className="truncate font-medium" title={project?.title ?? id}>
            {cloudProjectLabel(id, project?.title)}
          </strong>
        </div>
      )}
      {label && (
        <span className="truncate text-xs text-2" title={label}>
          {label}
        </span>
      )}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 empty:hidden">
        {details && (
          <div className="flex flex-col text-xs text-2">
            {!!versions?.length && (
              <span title={versions.join(', ')}>
                Submitted{' '}
                {versions.length === 1
                  ? versions[0].slice(-8)
                  : '· ' + versions.length + ' versions'}
              </span>
            )}
            {latest && (versions?.length !== 1 || latest !== versions[0]) && (
              <span title={latest}>Latest {latest.slice(-8)}</span>
            )}
          </div>
        )}
        {alreadyOpen ? null : unavailable ? (
          <div className="flex items-center gap-1 text-xs text-2">
            {cloud.projectListStatus.value === 'failed'
              ? 'Could not load projects'
              : 'Project unavailable'}
            <ActionButton
              Element="button"
              type="button"
              variant="ghost"
              iconOnly
              size="sm"
              title="Refresh cloud projects"
              aria-label="Refresh cloud projects"
              disabled={cloud.projectsLoading.value}
              onClick={() => void cloud.listProjects().catch(reportRejection)}
            >
              <CustomIcon name="refresh" className="h-4 w-4" aria-hidden />
            </ActionButton>
          </div>
        ) : (
          <ActionButton
            Element="link"
            variant="secondary"
            size="sm"
            className="no-underline"
            to={projectWorkspaceHref(
              { scope: 'project', project: { kind: 'cloud', id } },
              'manufacture'
            )}
            state={newWorkspaceTabHistory}
            title="Open the latest project in a new Manufacture tab"
          >
            Open project
            <CustomIcon
              name="arrowRight"
              className="h-4 w-4 -rotate-45"
              aria-hidden
            />
          </ActionButton>
        )}
      </div>
    </div>
  )
}

// The current customer endpoint returns JSON fields. Older SDK types describe
// specs as a string, so only render known scalar fields from an object.
function specifications(specs: unknown) {
  if (!specs || typeof specs !== 'object') return []
  return Object.entries(specs).flatMap(([key, value]) => {
    if (
      !['material', 'finish', 'quantity', 'needed_by', 'notes'].includes(key) ||
      (typeof value !== 'string' && typeof value !== 'number') ||
      value === ''
    )
      return []
    return [{ label: key.replaceAll('_', ' '), value }]
  })
}

function detailSummary(detail: FactoryCustomerJobDetail): RecentJob {
  const row = summary(detail.job)
  const parts = detail.current_version?.submitted_inputs?.parts
  if (parts?.length && detail.project_id && validate(detail.project_id)) {
    row.projectId = detail.project_id
    row.partCount = parts.length
    row.submitted = submittedModels(parts)
  }
  return row
}

function JobDetail({
  placement,
  id,
  account,
  back,
}: {
  id: string
  account: FactoryAccount
  back: () => void
} & GlobalAreaProps) {
  useSignals()
  const [loaded, setLoaded] = useState<{
    detail: FactoryCustomerJobDetail
    row: RecentJob
    previous?: SubmittedPart[]
  }>()
  const { detail, row, previous } = loaded ?? {}
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    account
      .detail(id, controller.signal)
      .then(async (result) => {
        if (controller.signal.aborted || account.lifetime.aborted) return
        if (result.job?.id !== id) {
          setFailed(true)
          return
        }
        const row = detailSummary(result)
        setLoaded({ detail: result, row })
        if (
          !row.submitted ||
          !row.jobVersionId ||
          result.current_version?.id !== row.jobVersionId
        )
          return
        account.rememberSubmission(row)
        if (
          !result.current_version.submitted_inputs?.parts.every((part) =>
            partExtension.test(part.path)
          )
        )
          return
        const previous = await account
          .previousParts(id, row.jobVersionId, controller.signal)
          .catch(() => undefined)
        if (
          previous?.length &&
          !controller.signal.aborted &&
          !account.lifetime.aborted
        )
          setLoaded({ detail: result, row, previous })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [account, id, attempt])
  const version = detail?.current_version
  const projectId = detail?.project_id
  const selected = projectId ? version?.submitted_inputs?.parts : undefined
  const revision =
    detail && detail.job.id === id ? revisionFor(detail) : undefined
  const draft = account.draft.value
  const [replacing, setReplacing] = useState<FactoryDraft>()
  const confirming = replacing === draft ? discardCopy(draft) : undefined
  const blocked =
    account.pending.value ||
    !!account.readingPart.value ||
    account.uncertain.value ||
    draft.copyUncertain
  const { registry } = useApp()
  function revise() {
    if (!revision || !account.canReplace(draft)) return
    const resume =
      !draft.receipt &&
      draft.jobId === id &&
      draft.jobVersionId === revision.jobVersionId
    if (!resume && hasSubmissionChanges(draft) && !confirming) {
      setReplacing(draft)
      return
    }
    const active = registry.optional(workspaceTabsService)?.selection.peek()
    if (placement && placement.arrangement !== active?.arrangement) return
    if (!resume) account.startRevision(draft, revision)
    if (active)
      registry
        .required(factoryService)
        .peek()
        .view.open(active.tabId, placement?.id)
    back()
  }
  return (
    <div className={styles.stack}>
      <button
        className="m-0 inline-flex items-center gap-1 self-start border-0 bg-transparent p-0 text-sm text-link hover:underline"
        type="button"
        onClick={back}
      >
        <CustomIcon name="arrowLeft" className="h-4 w-4" aria-hidden />
        All jobs
      </button>
      {detail && row ? (
        <>
          <JobSummary job={row} />
          {revision && (
            <div className="flex flex-wrap items-center gap-2">
              {confirming ? (
                <>
                  <p role="status" className="m-0 w-full">
                    <strong>{confirming.title}</strong> {confirming.description}{' '}
                    Discard it to continue with the revision for Job {id}.
                  </p>
                  <DiscardActions
                    action={confirming.action}
                    disabled={blocked}
                    keep={() => setReplacing(undefined)}
                    discard={revise}
                  />
                </>
              ) : (
                <ActionButton
                  Element="button"
                  type="button"
                  variant="primary"
                  className={styles.revise}
                  disabled={blocked}
                  onClick={revise}
                >
                  Revise job
                </ActionButton>
              )}
            </div>
          )}
          <CloudProject job={row} details />
          {selected && <RemovedParts parts={selected} previous={previous} />}
          {selected?.map((item) => (
            <PartRevisionCard part={item} previous={previous} key={item.path}>
              <dl className={styles.summary}>
                <dt>Part</dt>
                <dd>{item.path}</dd>
                <dt>Saved version</dt>
                <dd>{item.project_version_id}</dd>
                <RevisionFields part={item} previous={previous} />
                {item.supporting_files?.map((d) => (
                  <Fragment key={d.path + d.project_version_id}>
                    <dt>PDF</dt>
                    <dd>
                      {d.path} · {d.project_version_id}
                    </dd>
                  </Fragment>
                ))}
              </dl>
            </PartRevisionCard>
          ))}
          <dl className={styles.summary}>
            <dt>Submitted</dt>
            <dd>
              <JobDate value={detail.job.created_at} />
            </dd>
            <dt>Last edited</dt>
            <dd>
              <JobDate value={detail.job.updated_at} />
            </dd>
            {!selected && version?.file_names.length ? (
              <>
                <dt>Files</dt>
                <dd>{version.file_names.join(', ')}</dd>
              </>
            ) : null}
            {specifications(version?.specs).map(({ label, value }) => (
              <div key={label} className="contents">
                <dt className="first-letter:uppercase">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {detail.quote && (
              <>
                <dt>Quote expires</dt>
                <dd>
                  <JobDate value={detail.quote.expires_at} />
                </dd>
              </>
            )}
          </dl>
        </>
      ) : failed ? (
        <div role="alert" className={styles.stack}>
          Could not load this job.
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            className="self-start"
            onClick={() => retry(attempt + 1)}
          >
            Try again
          </ActionButton>
        </div>
      ) : (
        <span role="status">Loading job…</span>
      )}
      <Portal job={id} />
    </div>
  )
}

function History({
  placement,
  account,
  initial,
  inWorkspace,
}: {
  account: FactoryAccount
  initial?: string
  inWorkspace: boolean
} & GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const [selected, setSelected] = useState(initial)
  function select(id?: string) {
    const router = registry.optional(routerService)
    const location = router?.location.peek()
    if (!router || location?.pathname !== PATHS.HOME) {
      setSelected(id)
      return
    }
    const params = new URLSearchParams(location.search)
    params.delete('action')
    if (id) params.set('job', id)
    else params.delete('job')
    void Promise.resolve(
      router.navigate(PATHS.HOME + '?' + params.toString(), {
        replace: true,
        state: location.state,
      })
    ).catch(reportRejection)
  }
  const jobs = account.history.value
  const loading = account.loading.value
  const next = account.nextPage.value
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !account.loading.peek()) void account.refresh()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [account])

  if (selected)
    return (
      <div className={styles.area}>
        <div className={styles.history}>
          <JobDetail
            placement={placement}
            key={jobs.find((job) => job.id === selected)?.jobVersionId}
            id={selected}
            account={account}
            back={() => select(undefined)}
          />
        </div>
      </div>
    )

  const projects = registry.optional(cloudStorageService)?.projects.value
  const draft = account.draft.value
  const canResume =
    hasSubmissionChanges(draft) || !!draft.candidate || !!draft.receipt
  const titles = new Map(projects?.map(({ id, title }) => [id, title]))
  return (
    <Manufacturing
      placementId={placement?.id}
      inWorkspace={inWorkspace}
      notice={
        loading
          ? 'Loading Zoo Manufacturing jobs…'
          : account.failed.value
            ? 'Could not load Zoo Manufacturing jobs.'
            : undefined
      }
      history={{
        resume:
          inWorkspace && placement && canResume
            ? () => {
                const active = registry
                  .optional(workspaceTabsService)
                  ?.selection.peek()
                if (active?.arrangement === placement.arrangement)
                  registry
                    .required(factoryService)
                    .peek()
                    .view.open(active.tabId, placement.id)
              }
            : undefined,
        jobs: jobs.map((job) => {
          const title = job.projectId && titles.get(job.projectId)
          return title ? { ...job, title } : job
        }),
        hasMore: !!next,
        viewJob: inWorkspace ? select : undefined,
        project: (job) => inWorkspace && <CloudProject job={job} />,
        refresh: inWorkspace && (
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            iconOnly
            size="sm"
            title="Refresh jobs"
            aria-label="Refresh jobs"
            disabled={loading}
            onClick={() => void account.refresh()}
          >
            <CustomIcon name="refresh" aria-hidden />
          </ActionButton>
        ),
        footer: inWorkspace && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-2">
            <span className="truncate" title={account.owner}>
              {account.owner}
            </span>
            {account.failed.value && (
              <span role="alert">Could not load jobs. Try refreshing.</span>
            )}
            {loading ? (
              <span role="status">Loading jobs…</span>
            ) : next ? (
              <ActionButton
                Element="button"
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void account.refresh(next)}
              >
                Load more
              </ActionButton>
            ) : null}
            <Portal variant="ghost" />
          </div>
        ),
      }}
    />
  )
}

export default function ManufacturingJobs({ placement }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  const params = new URLSearchParams(
    registry.optional(routerService)?.location.value.search
  )
  const tabs = registry.optional(workspaceTabsService)
  const selection = tabs?.selection.value
  const workspace = selection?.workspace.id ?? workspaceIdFromSearch(params)
  const inWorkspace = workspace === 'manufacture'
  const target = state.view.target.value
  if (
    target &&
    tabs &&
    placement &&
    inWorkspace &&
    selection?.tabId === target.tabId &&
    selection.arrangement === placement.arrangement
  ) {
    const pane =
      target.placementId ??
      leaves(placement.arrangement.get()).find(
        (item) => item.areaId === 'manufacturing' && !item.collapsed
      )?.id
    if (pane === placement.id) {
      const tab = selectedTab(tabs)
      return (
        <JobFormView
          onBack={() => state.view.close()}
          binding={
            tab && tab.scope !== 'global'
              ? { opening: tab.opening, activePath: tab.file }
              : undefined
          }
        />
      )
    }
  }
  const job = inWorkspace && params.get('job')
  const initial = job && validate(job) ? job : undefined
  return 'account' in state ? (
    <History
      placement={placement}
      key={JSON.stringify([state.generation, initial])}
      account={state.account}
      initial={initial}
      inWorkspace={inWorkspace}
    />
  ) : (
    <Manufacturing
      placementId={placement?.id}
      inWorkspace={inWorkspace}
      notice={state.message}
    />
  )
}
