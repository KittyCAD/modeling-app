import type { DataShape } from '@src/lib/personalPlugins/interfaces'
import type {
  GuestContribution,
  PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import type {
  PluginManifest,
  PluginSource,
} from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'

export type Handlers = ReadonlyMap<string, ReadonlyMap<string, number>>
export type Broker = (
  request: unknown,
  origin: PluginSource
) => { value: unknown } | Error

/** A service sandbox has no commands, settings, document access or outgoing calls. */
export function registerServices(
  manifest: PluginManifest,
  registrations: GuestContribution[],
  hasCallback: (id: number) => boolean
): Handlers | Error {
  const handlers = new Map<string, Map<string, number>>()
  const invalid = new Error(
    'Register each declared service method exactly once during activation.'
  )
  for (const { kind, definition } of registrations) {
    if (kind !== 'service' || !isRecord(definition)) return invalid
    const { id, methods } = definition
    if (
      typeof id !== 'string' ||
      !manifest.provides?.some((k) => k === id) ||
      handlers.has(id) ||
      !isRecord(methods)
    )
      return invalid
    const contract = manifest.interfaces?.services.get(id)
    if (!contract || contract.length !== Object.keys(methods).length)
      return invalid
    const callbacks = new Map<string, number>()
    for (const { name } of contract) {
      const handler = methods[name]
      if (
        !isRecord(handler) ||
        typeof handler.callback !== 'number' ||
        !hasCallback(handler.callback)
      )
        return invalid
      callbacks.set(name, handler.callback)
    }
    handlers.set(id, callbacks)
  }
  return handlers.size && handlers.size === manifest.provides?.length
    ? handlers
    : invalid
}

const invalid = new Error(
  'The plugin sent data that does not match its declaration or exceeds the message limit.'
)
// Rebuild both sides of each message. Extra fields must never cross the boundary.
function project(
  shape: DataShape,
  value: unknown,
  budget = { left: 16000 }
): unknown {
  if (--budget.left < 0) return invalid
  if (typeof shape === 'string')
    return typeof value === shape &&
      (shape !== 'number' || Number.isFinite(value))
      ? value
      : invalid
  if ('element' in shape) {
    if (!isArray(value)) return invalid
    const items: unknown[] = []
    for (const item of value) {
      const next = project(shape.element, item, budget)
      if (isErr(next)) return next
      items.push(next)
    }
    return items
  }
  if (!isRecord(value) || isArray(value)) return invalid
  const fields: [string, unknown][] = []
  for (const field of shape.fields) {
    if (--budget.left < 0) return invalid
    if (!Object.hasOwn(value, field.name)) {
      if (field.optional) continue
      return invalid
    }
    const next = project(field.shape, value[field.name], budget)
    if (isErr(next)) return next
    fields.push([field.name, next])
  }
  return Object.fromEntries(fields)
}

/** Resolve each call against live installations. No guest receives a runtime or a reusable handle. */
export function routeCall(
  consumer: PluginManifest,
  request: unknown,
  providers: readonly { source: PluginSource; runtime: PluginRuntime }[]
): ReturnType<Broker> {
  const unavailable = new Error('The requested plugin service is unavailable.')
  if (!isRecord(request)) return unavailable
  const { id, method, input } = request
  if (typeof id !== 'string' || !consumer.requires?.some((k) => k === id))
    return unavailable
  const matches = providers.filter((p) => p.runtime.services?.has(id))
  if (matches.length !== 1) return unavailable
  const { source, runtime } = matches[0]
  const expected = consumer.interfaces?.services
    .get(id)
    ?.find((m) => m.name === method)
  const offered = source.manifest.interfaces?.services
    .get(id)
    ?.find((m) => m.name === method)
  const callback = expected && runtime.services?.get(id)?.get(expected.name)
  if (!expected || !offered || callback === undefined) return unavailable
  const sent = project(expected.input, input)
  if (isErr(sent)) return sent
  const received = project(offered.input, sent)
  if (isErr(received)) return received
  if (!isRecord(received)) return unavailable
  const reply = runtime.invokeData(callback, received)
  if (isErr(reply))
    return new Error('The other plugin could not complete the request.')
  const result = project(offered.output, reply.value)
  if (isErr(result)) return result
  const value = project(expected.output, result)
  return isErr(value) ? value : { value }
}
