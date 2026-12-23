import type {
  AddressContact,
  AddressPostalResponse,
  AddressResponse,
  Client,
} from '@kittycad/lib'
import { ApiError, addresses, factory } from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import {
  type ModelFile,
  type Part,
  parseSelection,
} from '@src/lib/manufacturing/part'
import { isErr } from '@src/lib/trap'

export type Delivery = {
  contact: AddressContact
  postal: AddressPostalResponse
  revision_id?: string
  saveAddress?: boolean
}

export interface Specifications {
  material: string
  finish: string
  quantity: number
  notes: string
}
export interface ConfiguredPart extends Part {
  specs: Specifications
}
export interface Order {
  parts: ConfiguredPart[]
  helpers?: ReadonlyMap<string, ModelFile[]>
  jobId?: string
  jobVersionId?: string
  delivery?: Delivery
  expedited: boolean
}

// USPS abbreviations for the 50 states and Washington, DC.
export const deliveryRegions: ReadonlyMap<string, string> = new Map([
  ['AL', 'Alabama'],
  ['AK', 'Alaska'],
  ['AZ', 'Arizona'],
  ['AR', 'Arkansas'],
  ['CA', 'California'],
  ['CO', 'Colorado'],
  ['CT', 'Connecticut'],
  ['DE', 'Delaware'],
  ['FL', 'Florida'],
  ['GA', 'Georgia'],
  ['HI', 'Hawaii'],
  ['ID', 'Idaho'],
  ['IL', 'Illinois'],
  ['IN', 'Indiana'],
  ['IA', 'Iowa'],
  ['KS', 'Kansas'],
  ['KY', 'Kentucky'],
  ['LA', 'Louisiana'],
  ['ME', 'Maine'],
  ['MD', 'Maryland'],
  ['MA', 'Massachusetts'],
  ['MI', 'Michigan'],
  ['MN', 'Minnesota'],
  ['MS', 'Mississippi'],
  ['MO', 'Missouri'],
  ['MT', 'Montana'],
  ['NE', 'Nebraska'],
  ['NV', 'Nevada'],
  ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'],
  ['NY', 'New York'],
  ['NC', 'North Carolina'],
  ['ND', 'North Dakota'],
  ['OH', 'Ohio'],
  ['OK', 'Oklahoma'],
  ['OR', 'Oregon'],
  ['PA', 'Pennsylvania'],
  ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'],
  ['SD', 'South Dakota'],
  ['TN', 'Tennessee'],
  ['TX', 'Texas'],
  ['UT', 'Utah'],
  ['VT', 'Vermont'],
  ['VA', 'Virginia'],
  ['WA', 'Washington'],
  ['DC', 'Washington, DC'],
  ['WV', 'West Virginia'],
  ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
])

export function deliveryFieldError(field: 'phone' | 'state', value: string) {
  if (field === 'state') {
    return deliveryRegions.has(value.trim().toUpperCase())
      ? ''
      : 'Select a US state or Washington, DC.'
  }
  const number = value.replace(/[\s().-]/g, '')
  return /^(?:\+?1)?[2-9]\d{2}[2-9]\d{6}$/.test(number) ||
    /^\+[2-9]\d{6,14}$/.test(number)
    ? ''
    : 'Enter a US phone number or an international number starting with + and the country code.'
}

export function completeAddress({ contact, postal }: Delivery) {
  return (
    postal.country === 'US' &&
    [contact.recipient, postal.street1, postal.city].every((field) =>
      field?.trim()
    ) &&
    !deliveryFieldError('phone', contact.phone ?? '') &&
    !deliveryFieldError('state', postal.state ?? '') &&
    /^\d{5}(-?\d{4})?$/.test(postal.zip ?? '')
  )
}

export class AddressRejectedError extends Error {}

export async function verifyDelivery(
  client: Client,
  delivery: Delivery
): Promise<Delivery | Error> {
  const unavailable =
    'Address verification is temporarily unavailable. Please try again.'
  const { contact, postal } = delivery
  try {
    const result = await addresses.verify_user_address({
      client,
      body: { contact, postal: { ...postal, country: 'US' } },
    })
    if (result.status === 'invalid') {
      const messages = [
        result.message,
        ...result.errors.map((error) => error.message),
      ]
      return new AddressRejectedError(
        [...new Set(messages.filter(Boolean))].join(' ') ||
          'Check the delivery address and try again.'
      )
    }
    if (result.status !== 'verified') return new Error(unavailable)
    const { country, street1, street2 = '', city, state, zip } = result.postal
    if (country !== 'US' || !street1 || !city || !state || !zip)
      return new Error(unavailable)
    const corrected = { country, street1, street2, city, state, zip }
    const suggested = {
      contact,
      postal: corrected,
      saveAddress: delivery.saveAddress,
    }
    if (!completeAddress(suggested))
      return new AddressRejectedError(
        'Select a valid US delivery address in the 50 states or Washington, DC.'
      )
    if (
      street1 === postal.street1 &&
      street2 === postal.street2 &&
      city === postal.city &&
      state === postal.state &&
      zip === postal.zip
    )
      return delivery
    // A saved address revision identifies the original postal data only.
    return suggested
  } catch (error) {
    return error instanceof ApiError && error.status === 400 && error.message
      ? new AddressRejectedError(error.message)
      : new Error(unavailable)
  }
}

export interface FactoryOptions {
  materials: string[]
  finishes: string[]
}

export interface Catalog extends FactoryOptions {
  addresses: AddressResponse[]
}

async function loadOptions(client: Client): Promise<FactoryOptions> {
  const [materials, finishes] = await Promise.all([
    collectApiPages(factory.get_user_factory_materials_pager({ client })),
    collectApiPages(factory.get_user_factory_finishes_pager({ client })),
  ])
  return {
    materials: materials.map((option) => option.name),
    finishes: finishes.map((option) => option.name),
  }
}

export async function loadCatalog(
  client: Client,
  org: boolean,
  includeDelivery = true
): Promise<Catalog> {
  const [options, saved] = await Promise.all([
    loadOptions(client),
    includeDelivery
      ? collectApiPages(
          org
            ? addresses.list_org_addresses_pager({ client })
            : addresses.list_user_addresses_pager({ client })
        )
      : [],
  ])
  return {
    ...options,
    addresses: saved.filter(completeAddress),
  }
}

export type Outcome =
  | {
      kind: 'submitted'
      id: string
      status: string
      current_version_id?: string
      submittedFile?: string
    }
  | { kind: 'rejected'; message: string; revision?: string }
  | { kind: 'uncertain' }

export const staleRevisionMessage =
  'This job has changed. Copy your edits before discarding this revision. Reopen the latest version in Manufacturing and reapply your edits.'

// Only immutable cloud references go over the wire. A revision may keep
// drawings from an earlier version after the customer explicitly accepts them.
type PinnedModel = Specifications & {
  path: string
  project_version_id: string
  supporting_files?: { path: string; project_version_id: string }[]
}
type PreparedJob = { projectId: string; parts: PinnedModel[] } & (
  | { jobId: string; jobVersionId: string; delivery?: never; expedited?: never }
  | { jobId?: never; delivery: Delivery; expedited: boolean }
)

function prepareJob({
  parts: selected,
  delivery,
  expedited,
  jobId,
  jobVersionId,
}: Order): PreparedJob | Error {
  const models = parseSelection(selected, jobId ? 'revision' : 'submission')
  if (isErr(models)) return models
  const { id: projectId, transferToOrgId } = models[0].project
  const invalid = new Error(
    'Check the part, specifications and delivery address.'
  )
  if (!projectId || transferToOrgId) return invalid
  const parts: PinnedModel[] = []
  for (const part of models) {
    const { material, finish, quantity } = part.specs
    const version = part.project.version
    if (
      !version ||
      !material.trim() ||
      !finish.trim() ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1
    )
      return invalid
    const supporting_files = []
    for (const drawing of part.drawings ?? []) {
      if (drawing.pending || !drawing.version) return invalid
      supporting_files.push({
        path: drawing.path,
        project_version_id: drawing.version,
      })
    }
    parts.push({
      path: part.entry,
      material,
      finish,
      quantity,
      notes: part.specs.notes,
      project_version_id: version,
      supporting_files: part.drawings && supporting_files,
    })
  }
  if (jobId) {
    if (!jobVersionId) return new Error(staleRevisionMessage)
    return { projectId, parts, jobId, jobVersionId }
  }
  if (!delivery || !completeAddress(delivery)) return invalid
  return { projectId, parts, delivery, expedited }
}

export async function submitJob(
  client: Client,
  org: boolean,
  order: Order,
  signal: AbortSignal,
  verified: () => boolean = () => true
): Promise<Outcome> {
  const paused = 'Verify the delivery account before submitting this job.'
  if (!verified()) return { kind: 'rejected', message: paused }
  const job = prepareJob(order)
  if (isErr(job)) return { kind: 'rejected', message: job.message }
  const { projectId, parts, delivery, expedited, jobId } = job
  let revision = delivery?.revision_id
  if (!jobId && delivery && !revision) {
    const body = {
      contact: delivery.contact,
      postal: { ...delivery.postal, country: 'US' as const },
      is_saved: !org && delivery.saveAddress === true,
    }
    try {
      signal.throwIfAborted()
      const address = await (org
        ? addresses.create_org_address({ client, body })
        : addresses.create_user_address({ client, body }))
      revision = address.revision_id
    } catch {
      return {
        kind: 'rejected',
        message:
          'Could not create the delivery address. Check the address and phone number.',
      }
    }
  }
  if ((!jobId && !revision) || signal.aborted)
    return { kind: 'rejected', message: 'Submission canceled before upload.' }
  // Membership may refresh while the delivery address is being created.
  // Keep its revision for a retry, but do not post to an unverified account.
  if (!verified()) return { kind: 'rejected', message: paused, revision }
  const body = new Blob(
    [
      JSON.stringify({
        project_id: projectId,
        parts,
        ...(!jobId
          ? {
              fields: {},
              shipping_address_revision_id: revision,
              is_expedited: expedited,
            }
          : { expected_version_id: job.jobVersionId }),
      }),
    ],
    { type: 'application/json' }
  )
  const upload = [{ name: 'body', data: body }]
  try {
    const result = await (jobId
      ? (org
          ? factory.create_org_factory_job_version
          : factory.create_user_factory_job_version)({
          client,
          job_id: jobId,
          files: upload,
        })
      : factory.create_user_factory_job({ client, files: upload }))
    if (
      typeof result?.id === 'string' &&
      result.id &&
      (!jobId || result.id === jobId) &&
      typeof result.status === 'string'
    )
      return {
        kind: 'submitted',
        id: result.id,
        status: result.status,
        current_version_id: result.current_version_id,
        submittedFile: parts.length === 1 ? parts[0].path : undefined,
      }
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408
    ) {
      if (
        jobId &&
        error.status === 409 &&
        error.error_code === 'factory_revision_conflict'
      )
        return { kind: 'rejected', message: staleRevisionMessage }
      return {
        kind: 'rejected',
        message: error.message || 'Check the job details and try again.',
        revision,
      }
    }
    // Factory may have committed the job before the connection failed.
  }
  return { kind: 'uncertain' }
}
