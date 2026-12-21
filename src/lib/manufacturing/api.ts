import type {
  AddressResponse,
  AddressContact,
  AddressPostalResponse,
  Client,
} from '@kittycad/lib'
import { addresses, ApiError, factory } from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import {
  selectionError,
  type ModelFile,
  type Part,
} from '@src/lib/manufacturing/part'
import type { DraftPart } from '@src/lib/manufacturing/draft'

export type Delivery = {
  contact: AddressContact
  postal: AddressPostalResponse
  revision_id?: string
}

export interface Line {
  part: Part
  material: string
  finish: string
  quantity: number
  notes: string
}
export interface Order {
  lines: Line[]
  helpers?: ReadonlyMap<string, ModelFile[]>
  jobId?: string
  delivery?: Delivery
  expedited: boolean
}

export function completeAddress({ contact, postal }: Delivery) {
  return (
    postal.country === 'US' &&
    [
      contact.recipient,
      contact.phone,
      postal.street1,
      postal.city,
      postal.state,
      postal.zip,
    ].every((field) => field?.trim())
  )
}

export interface FactoryOptions {
  materials: string[]
  finishes: string[]
}

export function lineForPart(
  part: DraftPart,
  catalog: FactoryOptions
): Line | Error {
  const { material, finish, notes } = part.specs
  const quantity = Number(part.specs.quantity)
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    return new Error('Quantity must be a positive whole number.')
  if (
    !catalog.materials.includes(material) ||
    !catalog.finishes.includes(finish)
  )
    return new Error(
      'Select a material and finish from the Zoo Manufacturing catalog.'
    )
  return { part, material, finish, quantity, notes: notes.trim() }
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

export function submittedModels(
  parts: readonly {
    path: string
    project_version_id?: string
    supporting_files?: readonly { project_version_id?: string }[]
  }[]
) {
  const pins = parts.flatMap((p) => [
    p.project_version_id,
    ...(p.supporting_files ?? []).map((d) => d.project_version_id),
  ])
  return {
    file: parts.length === 1 ? parts[0].path : undefined,
    versions: [...new Set(pins.filter((v): v is string => !!v))],
  }
}

export type Outcome =
  | {
      kind: 'submitted'
      id: string
      status: string
      current_version_id?: string
      submitted?: ReturnType<typeof submittedModels>
    }
  | { kind: 'rejected'; message: string; revision?: string }
  | { kind: 'uncertain' }

export async function submitJob(
  client: Client,
  org: boolean,
  order: Order,
  signal: AbortSignal,
  verified: () => boolean = () => true
): Promise<Outcome> {
  const paused = 'Verify the delivery account before submitting this job.'
  if (!verified()) return { kind: 'rejected', message: paused }
  const { lines, delivery, expedited, jobId } = order
  const projectId = lines[0]?.part.project?.id
  if (
    !projectId?.trim() ||
    (!jobId && (!delivery || !completeAddress(delivery))) ||
    lines.some(
      ({ part, material, finish, quantity }) =>
        !part.project?.version?.trim() ||
        part.project.transferToOrgId ||
        part.files?.length !== 0 ||
        !material.trim() ||
        !finish.trim() ||
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        part.drawings?.some(
          (drawing) => drawing.pending || !drawing.version?.trim()
        )
    ) ||
    selectionError(
      lines.map((line) => line.part),
      jobId ? 'revision' : 'submission'
    )
  )
    return {
      kind: 'rejected',
      message: 'Check the part, specifications and delivery address.',
    }
  const parts = lines.map(({ part, material, finish, quantity, notes }) => ({
    path: part.entry,
    material,
    finish,
    quantity,
    notes,
    project_version_id: part.project.version,
    supporting_files: part.drawings?.map((d) => ({
      path: d.path,
      project_version_id: d.version,
    })),
  }))
  let revision = delivery?.revision_id
  if (!jobId && delivery && !revision) {
    const body = {
      contact: delivery.contact,
      postal: { ...delivery.postal, country: 'US' as const },
      is_saved: false,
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
  // Membership may refresh while the one-time address is being created.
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
          : {}),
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
        submitted: submittedModels(parts),
      }
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408
    ) {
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
