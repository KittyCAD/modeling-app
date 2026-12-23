import {
  type GlobalAreaProps,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { leaves } from '@src/lib/workspaces/layout'
import { Request } from '@src/lib/manufacturing/FactoryArea'
import type { FactoryCustomerJobDetail } from '@kittycad/lib'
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
  specifications,
  summary,
} from '@src/lib/manufacturing/account'
import {
  DiscardActions,
  discardCopy,
} from '@src/lib/manufacturing/DiscardActions'
import { useOpenManufacture } from '@src/lib/manufacturing/openWorkspace'
import { cloudProjectLabel } from '@src/lib/manufacturing/project'
import { isPending, revisionFor } from '@src/lib/manufacturing/draft'
import {
  JobStatus,
  jobTimestamp,
  Manufacturing,
} from '@src/lib/manufacturing/JobsList'
import { QuotePanel, QuoteRowAction } from '@src/lib/manufacturing/QuotePanel'
import { Link as BillingLink } from '@src/lib/account/resources'
import { Portal } from '@src/lib/manufacturing/Portal'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  PERSONAL_CLOUD_PROJECT_LIBRARY_ID,
} from '@src/lib/projectLibraries'
import { reportRejection } from '@src/lib/trap'
import {
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  selectedProject,
  selectedTab,
} from '@src/lib/workspaces/tabs'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import { selectedJob } from '@src/lib/manufacturing/navigation'
import { Fragment, useEffect, useState } from 'react'
import { validate } from 'uuid'
import styles from './Factory.module.css'
import type { Binding } from '@src/lib/manufacturing/PartPicker'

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
    job.submittedFile ??
    (job.partCount
      ? job.partCount + (job.partCount === 1 ? ' part' : ' parts')
      : undefined)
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

function detailSummary(detail: FactoryCustomerJobDetail): RecentJob {
  const row = summary(detail.job)
  const parts = detail.current_version?.submitted_inputs?.parts
  if (parts?.length && detail.project_id && validate(detail.project_id)) {
    row.projectId = detail.project_id
    row.partCount = parts.length
    if (parts.length === 1) row.submittedFile = parts[0].path
  }
  return row
}

function JobDetail({
  initialQuote = false,
  placement,
  id,
  account,
  back,
  submitted,
}: {
  id: string
  initialQuote?: boolean
  submitted?: FactoryDraft
  account: FactoryAccount
  back: () => void
} & GlobalAreaProps) {
  useSignals()
  const [showQuote, setShowQuote] = useState(initialQuote)
  const [notice, setNotice] = useState('')
  const open = useOpenManufacture()
  const [loaded, setLoaded] = useState<{
    detail: FactoryCustomerJobDetail
    row: RecentJob
  }>()
  const { detail, row } = loaded ?? {}
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    const request =
      (!attempt && submitted?.receipt?.detail) ||
      account.detail(id, controller.signal)
    request
      .then((result) => {
        if (controller.signal.aborted || account.lifetime.aborted) return
        const expected = submitted?.receipt?.current_version_id
        if (
          result?.job?.id !== id ||
          (expected &&
            (result.job.current_version_id !== expected ||
              result.current_version?.id !== expected)) ||
          (submitted?.jobVersionId &&
            (!result.current_version ||
              result.current_version.id === submitted.jobVersionId ||
              result.current_version.id !== result.job.current_version_id))
        ) {
          setFailed(true)
          return
        }
        const row = detailSummary(result)
        setLoaded({ detail: result, row })
        if (row.jobVersionId && result.current_version?.id === row.jobVersionId)
          account.rememberSubmission(row)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [account, id, attempt, submitted])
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
  if (showQuote && detail?.quote && !failed) {
    return (
      <QuotePanel
        key={detail.quote.id}
        account={account}
        job={detail}
        back={(message) => {
          if (message) {
            setNotice(message)
            setLoaded(undefined)
            retry(attempt + 1)
          }
          if (initialQuote && !message) open({ job: id })
          else setShowQuote(false)
        }}
      />
    )
  }
  const content = (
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
          {notice && <p role="status">{notice}</p>}
          {notice === 'Quote accepted' && (
            <BillingLink
              to={
                '/account/manufacturing/invoice?' +
                new URLSearchParams({
                  job: id,
                  scope: account.org ? 'org' : 'user',
                }).toString()
              }
            >
              View paid invoice
            </BillingLink>
          )}
          {!detail.quote && ['new', 'quoting'].includes(detail.job.status) && (
            <p className="m-0 rounded-lg bg-2 p-3">
              When your quote is ready, open this job in Manufacturing and
              choose <strong>View quote</strong>. You can review it here, then
              approve and pay here or on the Zoo website.
            </p>
          )}
          {detail.quote && (
            <ActionButton
              Element="button"
              type="button"
              variant="primary"
              className="self-start"
              onClick={() => setShowQuote(true)}
            >
              View quote
            </ActionButton>
          )}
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
          {selected?.map((item) => (
            <dl key={item.path} className={styles.summary}>
              <dt>Part</dt>
              <dd>{item.path}</dd>
              <dt>Saved version</dt>
              <dd>{item.project_version_id}</dd>
              <dt>Material</dt>
              <dd>{item.material ?? 'None'}</dd>
              <dt>Finish</dt>
              <dd>{item.finish ?? 'None'}</dd>
              <dt>Quantity</dt>
              <dd>{item.quantity ?? 'None'}</dd>
              <dt>Notes</dt>
              <dd>{item.notes?.trim() ? item.notes : 'None'}</dd>
              {item.supporting_files?.map((d) => (
                <Fragment key={d.path + d.project_version_id}>
                  <dt>PDF</dt>
                  <dd>
                    {d.path} · {d.project_version_id}
                  </dd>
                </Fragment>
              ))}
            </dl>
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
  return (
    <div className={styles.area}>
      <div className={styles.history}>{content}</div>
    </div>
  )
}

function History({
  placement,
  account,
  selected,
  initialQuote,
  inWorkspace,
}: {
  account: FactoryAccount
  initialQuote?: boolean
  selected?: string | null
  inWorkspace: boolean
} & GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const open = useOpenManufacture()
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

  if (selected === null)
    return (
      <div>
        <p role="alert">This job link is invalid.</p>
        <button type="button" onClick={() => open({ action: 'all-jobs' })}>
          All jobs
        </button>
      </div>
    )
  if (selected)
    return (
      <JobDetail
        placement={placement}
        key={jobs.find((job) => job.id === selected)?.jobVersionId}
        id={selected}
        initialQuote={initialQuote}
        account={account}
        back={() => open({ action: 'all-jobs' })}
      />
    )

  const projects = registry.optional(cloudStorageService)?.projects.value
  const draft = account.draft.value
  const canResume =
    hasSubmissionChanges(draft) || !!draft.parts?.some(isPending)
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
                  open({ action: 'resume', placementId: placement.id })
              }
            : undefined,
        jobs: jobs.map((job) => {
          const title = job.projectId && titles.get(job.projectId)
          return title ? { ...job, title } : job
        }),
        hasMore: !!next,
        quote: (job) => <QuoteRowAction account={account} job={job} />,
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

export function JobFormView({
  binding,
  onBack,
  placement,
}: GlobalAreaProps & { binding?: Binding; onBack?: () => void }) {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  if ('account' in state) {
    const { account, generation } = state
    const draft = account.draft.value
    if (draft.receipt)
      return (
        <JobDetail
          key={generation}
          placement={placement}
          account={account}
          id={draft.receipt.id}
          submitted={draft}
          back={() => {
            if (account.draft.peek() !== draft) return
            account.discard(draft)
            onBack?.()
          }}
        />
      )
  }
  if (binding?.opening.project.value.version)
    return (
      <div className={styles.area}>
        {onBack && (
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            onClick={onBack}
          >
            All jobs
          </ActionButton>
        )}
        <p role="status" className="m-0 p-4">
          This saved version is read-only. Open the latest version of the
          project to request a quote or revise a job.
        </p>
      </div>
    )
  return (
    <div className={styles.request} data-reading-surface>
      {'account' in state ? (
        <Request
          key={state.generation}
          onBack={onBack}
          binding={binding}
          account={state.account}
        />
      ) : (
        <Request
          onBack={onBack}
          key="signed-out"
          binding={binding}
          message={state.message}
        />
      )}
    </div>
  )
}

export default function ManufacturingJobs({ placement }: GlobalAreaProps) {
  useSignals()
  const { registry } = useApp()
  const state = registry.required(factoryService).value
  const tabs = registry.optional(workspaceTabsService)
  const selection = tabs?.selection.value
  const inWorkspace = selection?.workspace.id === 'manufacture'
  const firstPane =
    placement && inWorkspace
      ? leaves(placement.arrangement.get()).find(
          (item) => item.areaId === 'manufacturing' && !item.collapsed
        )?.id
      : undefined
  const target = state.view.target.value
  if (
    target &&
    tabs &&
    placement &&
    inWorkspace &&
    selection?.tabId === target.tabId &&
    selection.arrangement === placement.arrangement
  ) {
    const pane = target.placementId ?? firstPane
    if (pane === placement.id) {
      const tab = selectedTab(tabs)
      return (
        <JobFormView
          placement={placement}
          onBack={() => {
            state.view.close()
          }}
          binding={
            tab && tab.scope !== 'global'
              ? { opening: tab.opening, activePath: tab.file }
              : undefined
          }
        />
      )
    }
  }
  const ownsJobUrl =
    inWorkspace &&
    (!placement ||
      (placement.id === firstPane &&
        (!selection || selection.arrangement === placement.arrangement)))
  const selected = ownsJobUrl && tabs ? selectedJob(tabs) : undefined
  return 'account' in state ? (
    <History
      placement={placement}
      key={JSON.stringify([state.generation, selected])}
      account={state.account}
      selected={selected?.id}
      initialQuote={selected?.kind === 'manufacturing.quote'}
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
