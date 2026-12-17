import { routerService } from '@src/registry/contracts/router'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import {
  copyDestinations,
  localFiles,
  saveLocalCopy,
  type CopyDestination,
} from '@src/lib/factory/local'
import { projects, type AddressResponse } from '@kittycad/lib'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useState } from 'react'
import { authService } from '@src/lib/auth/registry/contract'
import { useApp } from '@src/lib/boot'
import {
  loadFactoryOptions,
  loadSavedFiles,
  loadSubmittedJob,
  writeFactoryJob,
  type FactoryOwner,
} from '@src/lib/factory/api'
import {
  emptyDraft,
  replacePartSource,
  validateParts,
  type FactoryDraft,
  type FactoryForm,
  type FactoryPart,
  type SavedFile,
  type SubmittedFactoryJob,
} from '@src/lib/factory/jobs'
import { createKCClient } from '@src/lib/kcClient'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { isErr, reportRejection } from '@src/lib/trap'
import { withAPIBaseURL, withSiteBaseURL } from '@src/lib/withBaseURL'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import styles from './FactoryArea.module.css'

type Options = Awaited<ReturnType<typeof loadFactoryOptions>> & {
  canCreate: boolean
}
const button =
  'rounded border b-4 bg-2 px-3 py-1.5 hover:bg-3 disabled:opacity-50'
const field = 'min-w-0 w-full rounded border b-4 bg-default px-2 py-1.5'
const revisable = new Set(['new', 'quoting', 'waiting_on_customer'])

export default function FactoryArea({
  opening,
  formFor,
  lifetime,
}: ProjectAreaProps & {
  formFor: (key: string) => FactoryForm
  lifetime: AbortSignal
}) {
  useSignals()
  const auth = useApp().registry.optional(authService)
  const user = auth?.user.value
  const token = auth?.token.value
  const orgId = auth?.organization.current.value?.id
  const project = opening.project.value
  const projectId = project.storage?.projectId
  if (!user || !auth)
    return <p className="p-3">Sign in to submit parts to Zoo Manufacturing.</p>
  if (auth.organization.loading.value)
    return (
      <p className="p-3" role="status">
        Checking account access...
      </p>
    )
  if (auth.organization.error.value)
    return (
      <p className="p-3" role="alert">
        Could not check your organization. Reconnect to your account and try
        again.
      </p>
    )
  const root = project.contents.path
  const baseUrl = withAPIBaseURL('')
  const key = JSON.stringify([
    user.id,
    baseUrl,
    orgId,
    projectId,
    projectId ? null : root,
  ])
  return (
    <FactoryFormView
      key={key}
      form={formFor(key)}
      baseUrl={baseUrl}
      token={token ?? ''}
      projectId={projectId ?? ''}
      root={root}
      orgId={orgId}
      lifetime={lifetime}
      isCurrent={() =>
        !opening.signal.aborted &&
        !lifetime.aborted &&
        baseUrl === withAPIBaseURL('') &&
        !auth.organization.loading.peek() &&
        !auth.organization.error.peek() &&
        opening.project.peek().storage?.projectId === projectId &&
        opening.project.peek().contents.path === root &&
        auth.user.peek()?.id === user.id &&
        auth.token.peek() === (token ?? '') &&
        auth.organization.current.peek()?.id === orgId
      }
    />
  )
}

function FactoryFormView({
  form,
  token,
  baseUrl,
  projectId,
  root,
  orgId,
  lifetime,
  isCurrent,
}: {
  form: FactoryForm
  token: string
  baseUrl: string
  projectId: string
  root: string
  orgId?: string
  lifetime: AbortSignal
  isCurrent: () => boolean
}) {
  useSignals()
  const app = useApp()
  const local = !projectId
  const draft = form.draft.value
  const unknownCopy = draft.localCopy === 'unconfirmed'
  const copy = draft.localCopy === 'unconfirmed' ? undefined : draft.localCopy
  const busy = form.busy.value
  const uncertain = form.uncertain.value
  const owner: FactoryOwner = orgId ? 'org' : 'user'
  const [refresh, setRefresh] = useState(0)
  const [options, setOptions] = useState<Options>()
  const [loadError, setLoadError] = useState('')
  const [chosenVersion, setVersion] = useState('')
  const [loadedFiles, setLoadedFiles] = useState<{
    versionId: string
    files: Awaited<ReturnType<typeof loadSavedFiles>>
  }>()
  const [filesError, setFilesError] = useState('')
  const [model, setModel] = useState('')
  const [replacement, setReplacement] = useState<{
    target: SubmittedFactoryJob
    source: SavedFile
  }>()
  const [jobId, setJobId] = useState('')

  const sourceProject = copy?.id ?? projectId
  const [destinations, setDestinations] = useState<CopyDestination[] | null>()
  const choosingLibrary =
    local && !!orgId && !draft.localCopy && draft.stage === 'review'
  useEffect(() => {
    setDestinations(undefined)
    if (!choosingLibrary || !orgId) return
    let active = true
    void copyDestinations({ enabled: true, token, baseUrl }, orgId)
      .then((items) => {
        if (active) setDestinations(items)
      })
      .catch(() => {
        if (active) setDestinations(null)
      })
    return () => {
      active = false
    }
  }, [choosingLibrary, orgId, token, baseUrl, refresh])

  const destination = draft.destinationId
    ? destinations?.find((item) => item.id === draft.destinationId)
    : destinations?.length === 1
      ? destinations[0]
      : undefined
  const needsDestination = local && !!orgId && !copy && !destination
  const canEditDraft = Boolean(options && (draft.target || options.canCreate))
  const replacePath = replacement?.source.path
  const canApplyReplacement = ({ target, parts }: FactoryDraft) =>
    !replacement ||
    (replacement.target === target &&
      parts.some(
        (part) =>
          part.path === replacement.source.path &&
          part.project_version_id === replacement.source.project_version_id
      ))
  const replacementIsStale = !canApplyReplacement(draft)
  const versionId = local
    ? (copy?.version ?? 'Local files')
    : (!draft.target && draft.parts[0]?.project_version_id) ||
      options?.versions.find(({ id }) => id === chosenVersion)?.id ||
      options?.versions[0]?.id ||
      ''
  const versionAvailable =
    local || (options?.versions.some(({ id }) => id === versionId) ?? false)
  const savedFiles =
    versionAvailable && loadedFiles?.versionId === versionId
      ? loadedFiles.files
      : undefined
  const selectedModel =
    model ||
    (replacePath && savedFiles?.models.includes(replacePath) ? replacePath : '')
  useEffect(() => {
    const controller = new AbortController()
    const client = createKCClient(token, baseUrl, {
      signal: controller.signal,
      cache: 'no-store',
    })
    setLoadError('')
    setOptions(undefined)
    if (!projectId) {
      void loadFactoryOptions(client, owner, projectId, true)
        .then((data) => {
          if (!controller.signal.aborted)
            setOptions({ ...data, canCreate: true })
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setLoadError('Could not load manufacturing options.')
        })
      return () => controller.abort()
    }
    projects
      .get_project({ client, id: projectId })
      .then(async (project) => {
        if (controller.signal.aborted) return
        const eligible = orgId
          ? project.access.scope === 'organization' &&
            project.access.organization_id === orgId
          : project.access.scope === 'personal' && project.access.can_edit
        if (project.id !== projectId || !eligible) {
          setLoadError(
            'Open an editable personal project or a project in your organization.'
          )
          return
        }
        const canCreate = project.access.can_edit
        const data = await loadFactoryOptions(
          client,
          owner,
          projectId,
          canCreate
        )
        if (!controller.signal.aborted) setOptions({ ...data, canCreate })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoadError(
            'Could not load saved versions or manufacturing options.'
          )
      })
    return () => controller.abort()
  }, [token, baseUrl, projectId, orgId, owner, refresh])

  useEffect(() => {
    const controller = new AbortController()
    setLoadedFiles(undefined)
    setFilesError('')
    setModel('')
    if (canEditDraft && versionAvailable && draft.stage === 'edit') {
      const client = createKCClient(token, baseUrl, {
        signal: controller.signal,
        cache: 'no-store',
      })
      void (
        sourceProject
          ? loadSavedFiles(client, sourceProject, versionId)
          : localFiles(app, root)
      )
        .then((data) => {
          if (!controller.signal.aborted)
            setLoadedFiles({ versionId, files: data })
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setFilesError('Could not read files from this saved version.')
        })
    }
    return () => controller.abort()
  }, [
    token,
    baseUrl,
    sourceProject,
    versionId,
    options,
    canEditDraft,
    draft.stage,
    versionAvailable,
    root,
    app,
  ])

  const update = (patch: Partial<FactoryDraft>) => {
    if (isCurrent() && !form.busy.peek())
      form.draft.value = { ...form.draft.peek(), ...patch }
  }
  const resetDraft = () => {
    if (
      !isCurrent() ||
      form.busy.peek() ||
      form.uncertain.peek() ||
      form.draft.peek().localCopy === 'unconfirmed'
    )
      return
    form.draft.value = emptyDraft()
    form.problem.value = ''
    setReplacement(undefined)
    setVersion('')
  }
  const editPart = (path: string, change: Partial<FactoryPart>) => {
    update({
      parts: form.draft
        .peek()
        .parts.map((part) =>
          part.path === path ? { ...part, ...change } : part
        ),
    })
  }
  const address = options?.addresses.find(
    (item) => item.revision_id === draft.delivery.shipping_address_revision_id
  )
  const preferredAddress =
    options?.addresses.find((item) => item.is_default_shipping) ??
    options?.addresses[0]
  const selectedAddress = draft.delivery.shipping_address_revision_id
    ? address
    : preferredAddress
  const applySource = () => {
    if (!canEditDraft || !savedFiles?.models.includes(selectedModel)) return
    const value = form.draft.peek()
    const { parts, target } = value
    if (
      !target &&
      (!options?.canCreate ||
        (parts[0] && parts[0].project_version_id !== versionId))
    )
      return
    if (!canApplyReplacement(value)) return
    if (
      parts.some(
        (part) => part.path !== replacePath && part.path === selectedModel
      )
    ) {
      form.problem.value = 'That model is already on this job.'
      return
    }
    const source = { path: selectedModel, project_version_id: versionId }
    update({
      parts:
        replacePath === undefined
          ? [...parts, { ...source, material: '', finish: '', quantity: 1 }]
          : replacePartSource(parts, replacePath, source),
    })
    form.problem.value = ''
    setReplacement(undefined)
    setModel('')
  }
  const attachPdf = (partPath: string, path: string) => {
    if (!savedFiles?.pdfs.includes(path)) return
    const part = form.draft.peek().parts.find((part) => part.path === partPath)
    const supporting = part?.supporting_files ?? []
    if (
      supporting.some(
        (file) => file.path === path && file.project_version_id === versionId
      )
    )
      return
    editPart(partPath, {
      supporting_files: [
        ...supporting,
        { path, project_version_id: versionId },
      ],
    })
  }
  const review = () => {
    const value = form.draft.peek()
    if (!options || (!value.target && !options.canCreate)) return
    const problem =
      validateParts(value.parts) ??
      (!value.target && !versionAvailable
        ? 'The selected saved version is unavailable.'
        : !value.target && !selectedAddress
          ? 'Choose a saved shipping address.'
          : '')
    form.problem.value = problem
    if (problem) return
    update({
      stage: 'review',
      delivery: {
        ...value.delivery,
        shipping_address_revision_id: selectedAddress?.revision_id ?? '',
      },
    })
  }
  const submit = async () => {
    if (
      !isCurrent() ||
      form.busy.peek() ||
      form.uncertain.peek() ||
      form.draft.peek() !== draft ||
      unknownCopy ||
      needsDestination ||
      form.draft.peek().stage !== 'review' ||
      !options
    )
      return
    const value = form.draft.peek()
    if (
      !value.target &&
      (!options.canCreate || !selectedAddress || !versionAvailable)
    )
      return
    form.busy.value = true
    form.problem.value = ''
    try {
      let prepared = value
      if (local && !value.localCopy) {
        const saved = await saveLocalCopy(
          app,
          root,
          { enabled: true, token, baseUrl },
          orgId,
          value.parts,
          isCurrent,
          destination
        )
        if (!saved || form.draft.peek() !== value || lifetime.aborted) return
        if ('uncertain' in saved) {
          form.draft.value = { ...value, localCopy: 'unconfirmed' }
          return
        }
        // The copy belongs to this draft even if its Area closed while Cloud was saving.
        prepared = {
          ...value,
          localCopy: saved,
          parts: value.parts.map((part) => replaceVersion(part, saved.version)),
        }
        form.draft.value = prepared
      }
      if (!isCurrent() || prepared.localCopy === 'unconfirmed') return
      const id = prepared.localCopy?.id ?? projectId
      if (!id) return
      const result = await writeFactoryJob(
        createKCClient(token, baseUrl, { signal: lifetime }),
        id,
        prepared.parts,
        prepared.target
          ? { owner, jobId: prepared.target.id }
          : { delivery: prepared.delivery }
      )
      if (lifetime.aborted) return
      if (result.ok) {
        form.draft.value = {
          ...prepared,
          stage: 'receipt',
          receipt: result.job,
        }
        if (isCurrent()) setRefresh((n) => n + 1)
      } else {
        form.problem.value = result.message
        form.uncertain.value = result.uncertain
      }
    } catch {
      if (form.draft.peek().localCopy || !local) {
        form.uncertain.value = true
        form.problem.value =
          'Factory did not confirm the job. Check your jobs before trying again.'
      } else {
        form.problem.value =
          'Could not prepare or save the Zoo Cloud copy. Check your saved files and library. No job was submitted.'
      }
    } finally {
      form.busy.value = false
    }
  }
  const openJob = async (id: string) => {
    if (!isCurrent() || !options || form.busy.peek()) return
    form.busy.value = true
    form.problem.value = ''
    try {
      const result = await loadSubmittedJob(
        createKCClient(token, baseUrl, { signal: lifetime }),
        owner,
        projectId,
        id
      )
      if (!isCurrent()) return
      if (isErr(result)) {
        form.problem.value = result.message
        return
      }
      if (!revisable.has(result.status)) {
        form.problem.value = 'This job cannot be revised at its current status.'
        return
      }
      form.draft.value = {
        ...emptyDraft(),
        target: result,
        parts: result.parts,
      }
      form.uncertain.value = false
      setReplacement(undefined)
      setVersion('')
    } catch {
      if (isCurrent())
        form.problem.value = 'Could not open that manufacturing job.'
    } finally {
      form.busy.value = false
    }
  }

  const portal = withSiteBaseURL('/account/manufacturing')
  const showPriorJobs = Boolean(options?.jobs.length)
  const draftBlocksAnotherJob =
    draft.parts.length > 0 &&
    canEditDraft &&
    draft.stage !== 'receipt' &&
    !uncertain
  const receiptUrl =
    draft.receipt && `${portal}?job=${encodeURIComponent(draft.receipt.id)}`
  return (
    <div
      className={styles.area}
      data-reading-surface
      aria-busy={busy || (!options && !loadError)}
    >
      <AreaMenu>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setOptions(undefined)
            setRefresh((n) => n + 1)
          }}
        >
          Refresh manufacturing data
        </button>
      </AreaMenu>
      <div className={styles.content}>
        <div className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">
            {draft.target
              ? 'Revise manufacturing job'
              : options && !options.canCreate
                ? 'Manufacturing jobs'
                : 'Manufacturing request'}
          </h2>
          {loadError ? (
            <p role="alert">{loadError}</p>
          ) : (
            !options && (
              <p role="status">
                Loading saved versions and manufacturing options...
              </p>
            )
          )}
          {copy && (
            <div className="grid gap-1 break-words">
              <p>
                Saved in Zoo Cloud. This request uses that copy, even if you
                change local files.
              </p>
              <button
                type="button"
                className={button}
                disabled={busy || uncertain}
                onClick={() => {
                  if (!isCurrent() || form.uncertain.peek()) return
                  const opening = app.registry.required(routerService).navigate(
                    projectWorkspaceHref({
                      scope: 'project',
                      project: { kind: 'cloud', id: copy.id },
                    })
                  )
                  if (opening) void opening.catch(reportRejection)
                }}
              >
                Open saved project
              </button>
            </div>
          )}
          {options && form.problem.value && (
            <p role="alert">{form.problem.value}</p>
          )}
          {!options ? null : draft.stage === 'receipt' &&
            draft.receipt &&
            receiptUrl ? (
            <>
              <p role="status">Job {draft.target ? 'revised' : 'submitted'}.</p>
              <a
                className="break-all underline"
                href={receiptUrl}
                onClick={openExternalBrowserIfDesktop(receiptUrl)}
                target="_blank"
                rel="noreferrer"
              >
                View job {draft.receipt.id}
              </a>
              <PartSummary draft={draft} />
              <div className="flex flex-wrap gap-2">
                {!local && (
                  <button
                    type="button"
                    className={button}
                    disabled={!options || busy}
                    onClick={() =>
                      draft.receipt && void openJob(draft.receipt.id)
                    }
                  >
                    Revise job
                  </button>
                )}
                {options.canCreate && (
                  <button type="button" className={button} onClick={resetDraft}>
                    Add Job
                  </button>
                )}
              </div>
            </>
          ) : !canEditDraft ? (
            <p>
              {showPriorJobs
                ? 'Open a job from this project to revise it. Only project editors can submit a new job.'
                : 'This project has no jobs to revise. Only project editors can submit a new job.'}
            </p>
          ) : draft.stage === 'review' ? (
            <>
              {draft.target && (
                <p>Submitting this revision invalidates any existing quotes.</p>
              )}
              <PartSummary draft={draft} />
              {!draft.target && selectedAddress && (
                <p>
                  Ship to {addressName(selectedAddress)}.{' '}
                  {draft.delivery.is_expedited
                    ? 'Expedited shipping requested.'
                    : 'Standard shipping.'}
                </p>
              )}
              {!draft.target && (!selectedAddress || !versionAvailable) && (
                <p role="alert">
                  {!versionAvailable
                    ? 'The selected saved version is unavailable.'
                    : 'Choose an available saved shipping address before submitting.'}
                </p>
              )}
              {choosingLibrary &&
                (destinations === undefined ? (
                  <p role="status">Loading Zoo Cloud libraries...</p>
                ) : destinations === null ? (
                  <p role="alert">
                    Could not load Zoo Cloud libraries. Refresh manufacturing
                    data to try again.
                  </p>
                ) : destinations.length ? (
                  <Choice
                    label="Zoo Cloud library"
                    value={destination?.id ?? ''}
                    empty="Choose an organization library"
                    disabled={busy}
                    choices={destinations.map((item) => ({
                      value: item.id,
                      label: item.name,
                    }))}
                    onChange={(destinationId) => update({ destinationId })}
                  />
                ) : (
                  <p role="alert">
                    No eligible organization library is available. Create a Zoo
                    Cloud library, then refresh.
                  </p>
                ))}
              {unknownCopy && (
                <div className="grid gap-2">
                  <p role="alert">
                    Check Zoo Cloud for a saved copy before trying again.
                    Factory has not received a job. If the copy is there, open
                    it from Home to submit the saved version. Retrying a delayed
                    save can create a duplicate copy.
                  </p>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => update({ localCopy: undefined })}
                  >
                    I checked and no copy appeared
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      if (
                        isCurrent() &&
                        form.draft.peek() === draft &&
                        !form.busy.peek()
                      ) {
                        form.draft.value = emptyDraft()
                        form.problem.value = ''
                      }
                    }}
                  >
                    Discard local request
                  </button>
                </div>
              )}
              {uncertain && (
                <div className="flex flex-col items-start gap-2">
                  <a
                    className="underline"
                    href={portal}
                    onClick={openExternalBrowserIfDesktop(portal)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Check Manufacturing Jobs
                  </a>
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      form.uncertain.value = false
                      form.problem.value = ''
                      if (!copy) update({ stage: 'edit' })
                    }}
                  >
                    I checked and no submission appeared
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={button}
                  disabled={busy || uncertain || unknownCopy}
                  onClick={() => {
                    if (!isCurrent() || form.draft.peek() !== draft) return
                    form.problem.value = ''
                    update({ stage: 'edit' })
                  }}
                >
                  Back to edit
                </button>
                {copy && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy || uncertain}
                    onClick={() => {
                      if (
                        !isCurrent() ||
                        form.draft.peek() !== draft ||
                        form.uncertain.peek()
                      )
                        return
                      form.problem.value = ''
                      update({
                        stage: 'edit',
                        localCopy: undefined,
                        parts: draft.parts.map((part) =>
                          replaceVersion(part, 'Local files')
                        ),
                      })
                    }}
                  >
                    Use updated local files
                  </button>
                )}
                <button
                  type="button"
                  className={button}
                  disabled={
                    busy ||
                    uncertain ||
                    unknownCopy ||
                    needsDestination ||
                    !options ||
                    (!draft.target && (!selectedAddress || !versionAvailable))
                  }
                  onClick={() => void submit()}
                >
                  {busy
                    ? 'Submitting...'
                    : draft.target
                      ? 'Submit revision'
                      : copy
                        ? 'Retry saved job'
                        : 'Submit one job'}
                </button>
              </div>
            </>
          ) : (
            options && (
              <>
                {draft.target && (
                  <p className="break-all">
                    Job {draft.target.id}. Choose only the models you want to
                    replace. The rest stay on their submitted versions.
                  </p>
                )}
                <fieldset
                  disabled={busy}
                  className="flex min-w-0 flex-col gap-2"
                >
                  <legend className="font-semibold">
                    {!sourceProject
                      ? 'Choose local models'
                      : 'Choose saved models'}
                  </legend>
                  <p>Unsaved edits are not included.</p>
                  {!local && (
                    <Choice
                      label="Saved version"
                      value={versionId}
                      empty={
                        !options.versions.length
                          ? 'No saved versions'
                          : undefined
                      }
                      disabled={Boolean(!draft.target && draft.parts.length)}
                      choices={options.versions.map((version) => ({
                        value: version.id,
                        label: `${version.is_current ? 'Latest save: ' : ''}${new Date(version.created_at).toLocaleString()} (${version.id})`,
                      }))}
                      onChange={(id) => {
                        setVersion(id)
                        setModel('')
                      }}
                    />
                  )}
                  {filesError && <p role="alert">{filesError}</p>}
                  {versionId && !versionAvailable && (
                    <p>This saved version is unavailable.</p>
                  )}
                  {!filesError && versionAvailable && !savedFiles && (
                    <p role="status">Loading saved files...</p>
                  )}
                  {savedFiles && !savedFiles.models.length && (
                    <p>This version has no saved KCL models.</p>
                  )}
                  {replacementIsStale && (
                    <p role="status">
                      This part changed in another Area. Choose it again to
                      replace its model.
                    </p>
                  )}
                  {replacePath && (
                    <p className="break-all">Replacing {replacePath}</p>
                  )}
                  <Choice
                    label="Model file"
                    empty="Choose a KCL file"
                    value={selectedModel}
                    disabled={!savedFiles?.models.length}
                    choices={savedFiles?.models}
                    onChange={setModel}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={button}
                      disabled={
                        replacementIsStale ||
                        !savedFiles?.models.includes(selectedModel)
                      }
                      onClick={applySource}
                    >
                      {replacePath === undefined
                        ? 'Add part'
                        : 'Apply model replacement'}
                    </button>
                    {replacePath !== undefined && (
                      <button
                        type="button"
                        className={button}
                        onClick={() => setReplacement(undefined)}
                      >
                        Cancel replacement
                      </button>
                    )}
                  </div>
                </fieldset>
                {draft.parts.map((part) => (
                  <fieldset
                    key={part.path}
                    disabled={busy}
                    className="flex min-w-0 flex-col gap-2 rounded border b-4 p-3"
                  >
                    <legend className="break-all font-semibold">
                      {part.path}
                    </legend>
                    <code className="break-all text-xs">
                      {part.project_version_id === 'Local files'
                        ? 'Local file'
                        : 'Saved version ' + part.project_version_id}
                    </code>
                    <label>
                      Quantity
                      <input
                        className={field}
                        type="number"
                        min="1"
                        step="1"
                        value={Number.isNaN(part.quantity) ? '' : part.quantity}
                        onChange={(event) =>
                          editPart(part.path, {
                            quantity: event.target.valueAsNumber,
                          })
                        }
                      />
                    </label>
                    <Choice
                      label="Material"
                      empty="Choose material"
                      value={part.material}
                      choices={catalogOptions(options.materials, part.material)}
                      onChange={(material) => editPart(part.path, { material })}
                    />
                    <Choice
                      label="Finish"
                      empty="Choose finish"
                      value={part.finish}
                      choices={catalogOptions(options.finishes, part.finish)}
                      onChange={(finish) => editPart(part.path, { finish })}
                    />
                    <label>
                      Manufacturing notes
                      <textarea
                        className={field}
                        value={part.notes ?? ''}
                        onChange={(event) =>
                          editPart(part.path, { notes: event.target.value })
                        }
                      />
                    </label>
                    {part.supporting_files?.map((file) => (
                      <p
                        key={JSON.stringify([
                          file.path,
                          file.project_version_id,
                        ])}
                        className="break-all"
                      >
                        {file.path}{' '}
                        <button
                          type="button"
                          className="underline"
                          onClick={() =>
                            editPart(part.path, {
                              supporting_files: part.supporting_files?.filter(
                                (item) => item !== file
                              ),
                            })
                          }
                        >
                          Remove PDF
                        </button>
                      </p>
                    ))}
                    {Boolean(savedFiles?.pdfs.length) && (
                      <Choice
                        label="Attach saved PDF"
                        choices={savedFiles?.pdfs}
                        empty="Choose a PDF from the selected version"
                        value=""
                        onChange={(path) => attachPdf(part.path, path)}
                      />
                    )}
                    <div className="flex flex-wrap gap-2">
                      {draft.target && (
                        <button
                          type="button"
                          className={button}
                          onClick={() => {
                            if (draft.target)
                              setReplacement({
                                target: draft.target,
                                source: part,
                              })
                            setModel('')
                          }}
                        >
                          Replace model
                        </button>
                      )}
                      <button
                        type="button"
                        className={button}
                        onClick={() => {
                          setReplacement(undefined)
                          update({
                            parts: draft.parts.filter(
                              (item) => item.path !== part.path
                            ),
                          })
                        }}
                      >
                        Remove part
                      </button>
                    </div>
                  </fieldset>
                ))}
                {!draft.target && (
                  <fieldset
                    disabled={busy}
                    className="flex min-w-0 flex-col gap-2"
                  >
                    <legend className="font-semibold">Shipping</legend>
                    {options.addresses.length ? (
                      <Choice
                        label="Saved address"
                        value={selectedAddress?.revision_id ?? ''}
                        empty={
                          !selectedAddress
                            ? 'Choose saved shipping address'
                            : undefined
                        }
                        choices={options.addresses.map((item) => ({
                          value: item.revision_id,
                          label: addressName(item),
                        }))}
                        onChange={(id) =>
                          update({
                            delivery: {
                              ...draft.delivery,
                              shipping_address_revision_id: id,
                            },
                          })
                        }
                      />
                    ) : (
                      <p>
                        Add a US shipping address on{' '}
                        <a
                          className="underline"
                          href={portal}
                          onClick={openExternalBrowserIfDesktop(portal)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Manufacturing Jobs
                        </a>
                        , then refresh this Area.
                      </p>
                    )}
                    <label className="flex gap-2">
                      <input
                        type="checkbox"
                        checked={draft.delivery.is_expedited}
                        onChange={(event) =>
                          update({
                            delivery: {
                              ...draft.delivery,
                              is_expedited: event.target.checked,
                            },
                          })
                        }
                      />{' '}
                      Request expedited shipping
                    </label>
                  </fieldset>
                )}
                <div className="flex flex-wrap gap-2">
                  {(draft.target || draft.parts.length > 0) && (
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      onClick={resetDraft}
                    >
                      {draft.target ? 'Cancel revision' : 'Clear draft'}
                    </button>
                  )}
                  <button
                    type="button"
                    className={button}
                    disabled={busy || replacePath !== undefined}
                    onClick={review}
                  >
                    Review {draft.target ? 'revision' : 'request'}
                  </button>
                </div>
              </>
            )
          )}
        </div>
        {!local && options && (showPriorJobs || uncertain) && (
          <aside className="flex min-w-0 flex-col gap-2">
            <h3 className="font-semibold">Jobs from this project</h3>
            <Choice
              label="Manufacturing job"
              empty="Choose a job"
              value={jobId}
              onChange={setJobId}
              choices={options.jobs.map((job) => ({
                value: job.id,
                label: `${job.id} (${job.status.replaceAll('_', ' ')})`,
              }))}
            />
            <button
              type="button"
              className={button}
              disabled={!jobId || busy || draftBlocksAnotherJob}
              onClick={() => void openJob(jobId)}
            >
              Open for revision
            </button>
            {draftBlocksAnotherJob && (
              <p>Finish or clear this draft before opening another job.</p>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

function replaceVersion(part: FactoryPart, version: string): FactoryPart {
  return {
    ...part,
    project_version_id: version,
    supporting_files: part.supporting_files?.map((file) => ({
      ...file,
      project_version_id: version,
    })),
  }
}

function addressName(address: AddressResponse) {
  return [
    address.contact.recipient,
    address.postal.street1,
    address.postal.city,
    address.postal.state,
    address.postal.zip,
  ]
    .filter(Boolean)
    .join(', ')
}

function catalogOptions(names: string[], selected: string) {
  return selected && !names.includes(selected) ? [selected, ...names] : names
}

function Choice({
  label,
  value,
  empty,
  choices,
  disabled,
  onChange,
}: {
  label: string
  value: string
  empty?: string
  choices?: readonly (string | { label: string; value: string })[]
  disabled?: boolean
  onChange: (value: string) => void
}) {
  return (
    <label>
      {label}
      <select
        className={field}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {empty && <option value="">{empty}</option>}
        {choices?.map((choice) => {
          const item =
            typeof choice === 'string'
              ? { label: choice, value: choice }
              : choice
          return (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          )
        })}
      </select>
    </label>
  )
}

function PartSummary({ draft }: { draft: FactoryDraft }) {
  return (
    <ol className="grid gap-2">
      {draft.parts.map((part) => {
        const submitted = draft.target?.parts.find(
          (item) => item.path === part.path
        )
        const unchanged = JSON.stringify(submitted) === JSON.stringify(part)
        return (
          <li key={part.path} className="rounded border b-4 p-3 break-words">
            <strong>{part.path}</strong>
            {draft.target && <> ({unchanged ? 'unchanged' : 'updated'})</>}
            <p>
              {part.quantity} / {part.material} / {part.finish}
            </p>
            <code className="break-all text-xs">
              {part.project_version_id === 'Local files'
                ? 'Local file'
                : 'Saved version ' + part.project_version_id}
            </code>
            {part.notes && <p>{part.notes}</p>}
            {part.supporting_files?.map((file) => (
              <p key={JSON.stringify([file.path, file.project_version_id])}>
                {file.path}{' '}
                <code className="break-all text-xs">
                  {file.project_version_id}
                </code>
              </p>
            ))}
          </li>
        )
      })}
      {draft.target?.parts
        .filter((part) => !draft.parts.some((item) => item.path === part.path))
        .map((part) => (
          <li key={part.path} className="break-words">
            {part.path} (removed)
          </li>
        ))}
    </ol>
  )
}
