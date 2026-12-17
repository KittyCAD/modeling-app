import type {
  AddressResponse,
  AddressContact,
  AddressPostalResponse,
  Client,
} from '@kittycad/lib'
import { addresses, ApiError, factory } from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import type { Part } from '@src/lib/manufacturing/part'

export type Delivery = {
  contact: AddressContact
  postal: AddressPostalResponse
  revision_id?: string
}

export interface Order {
  part: Part
  material: string
  finish: string
  quantity: number
  notes: string
  delivery: Delivery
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

export interface Catalog extends FactoryOptions {
  addresses: AddressResponse[]
}

export async function loadOptions(client: Client): Promise<FactoryOptions> {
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
  org: boolean
): Promise<Catalog> {
  const [options, saved] = await Promise.all([
    loadOptions(client),
    collectApiPages(
      org
        ? addresses.list_org_addresses_pager({ client })
        : addresses.list_user_addresses_pager({ client })
    ),
  ])
  return {
    ...options,
    addresses: saved.filter(completeAddress),
  }
}

export type Outcome =
  | { kind: 'submitted'; id: string; status: string }
  | { kind: 'rejected'; message: string; revision?: string }
  | { kind: 'uncertain' }

export async function submitJob(
  client: Client,
  org: boolean,
  order: Order,
  signal: AbortSignal
): Promise<Outcome> {
  const { material, finish, quantity, notes, delivery, expedited, part } = order
  if (
    !material.trim() ||
    !finish.trim() ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    !completeAddress(delivery) ||
    !part.files.length
  )
    return {
      kind: 'rejected',
      message: 'Check the part, specifications and delivery address.',
    }
  let revision = delivery.revision_id
  if (!revision) {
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
  if (!revision || signal.aborted)
    return { kind: 'rejected', message: 'Submission canceled before upload.' }
  // Match the Factory portal. The SDK uses the name for both the form field
  // and filename, which preserves project-relative paths for KCL imports.
  const body = new Blob(
    [
      JSON.stringify({
        fields: { material, finish, quantity, notes },
        shipping_address_revision_id: revision,
        is_expedited: expedited,
      }),
    ],
    { type: 'application/json' }
  )
  try {
    const result = await factory.create_user_factory_job({
      client,
      files: [
        { name: 'body', data: body },
        ...part.files.map(({ path, data }) => ({
          name: path,
          data: new File([data], path),
        })),
      ],
    })
    if (
      typeof result?.id === 'string' &&
      result.id &&
      typeof result.status === 'string'
    )
      return { kind: 'submitted', id: result.id, status: result.status }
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
