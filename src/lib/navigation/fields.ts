import type { Persistence } from '@src/lib/navigation/registry/persistence'

/** Keep feature fields out of command arguments, resource identifiers and loaders. */
export function splitFields(search: string) {
  const params = new URLSearchParams(search)
  const fields = new URLSearchParams()
  for (const [key, value] of [...params]) {
    if (!key.startsWith('ui.')) continue
    fields.append(key, value)
    params.delete(key)
  }
  return {
    fields,
    search: fields.size ? (params.size ? '?' + params.toString() : '') : search,
  }
}

export function restoreFields(owners: Persistence, fields: URLSearchParams) {
  for (const owner of owners) {
    if (owner.kind !== 'field') continue
    const values = fields.getAll('ui.' + owner.key)
    owner.restore(values.length === 1 ? values[0] : undefined)
  }
}

export function publishedFields(owners: Persistence) {
  const fields = new URLSearchParams()
  for (const owner of owners) {
    if (owner.kind !== 'field') continue
    const value = owner.publish()
    if (value !== undefined) fields.set('ui.' + owner.key, value)
  }
  return fields.toString()
}
