import type { PluginAccess } from '@src/lib/personalPlugins/permissions'
import type { ReadonlySignal } from '@preact/signals-core'

/** The host binds a guest function to its owning runtime while reading a
 * contribution. Plain JSON cannot supply an instance of this class. */
export class PluginCallback {
  constructor(
    readonly invoke: () => Error | undefined,
    readonly observedPermissions: ReadonlySignal<
      readonly PluginPermission[] | undefined
    >,
    readonly request: (
      input: Record<string, unknown>
    ) => { value: unknown } | Error
  ) {}
}

const v1Contracts = {
  service: 'service@1',
  command: 'command@1',
  settings: 'settings@1',
  executor: 'executor@1',
  editorView: 'editorView@1',
} as const
function isContributionKind(value: string): value is keyof typeof v1Contracts {
  return Object.hasOwn(v1Contracts, value)
}

import {
  registerServices,
  type Broker,
  type Handlers,
} from '@src/lib/personalPlugins/broker'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import { signal } from '@preact/signals-core'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
} from 'quickjs-emscripten-core'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import type { PluginPermission } from '@src/lib/personalPlugins/persistence'
import { isErr } from '@src/lib/trap'
import {
  readPluginSetting,
  type ReadPluginSetting,
} from '@src/lib/personalPlugins/settings/schema'

/** JSON messages are inspected by host adapters before any application contribution is installed. */
export interface GuestContribution {
  kind: keyof typeof v1Contracts
  definition: unknown
}

export interface PluginRuntime {
  readonly source: PluginSource
  readonly pluginName: string
  readonly allows: (permission: string) => boolean
  services?: Handlers
  contributions: readonly GuestContribution[]
  dispose: () => void
}

const bootstrap = `
((publish, notify, readSetting, dispatch) => {
  const stringify = JSON.stringify;
  const callbacks = Object.create(null);
  let callbackCount = 0;
  let activating = true;
  const zds = Object.freeze({
    contribute(kind, value) {
      if (!activating) throw new Error('Contribute only during activation');
      // Only this serializer can issue a marker. Check the containing object's
      // identity because a plugin can guess the index of another handler.
      let marker;
      const message = stringify({ __proto__: null, kind, definition: value }, function (key, item) {
        if (key === '$zdsCallback' && this !== marker)
          throw new Error('Reserved plugin callback field');
        if (typeof item !== 'function') return item;
        if (callbackCount >= 128) throw new Error('Callback limit exceeded');
        const index = callbackCount++;
        callbacks[index] = item;
        marker = { __proto__: null, $zdsCallback: index };
        return marker;
      });
      const error = publish(message);
      if (error) throw new Error(error);
    },
    services: () => Object.freeze({
      provide(id, methods) { zds.contribute('service', {id, methods}); },
      call(id, method, input) {
        const reply = JSON.parse(dispatch(JSON.stringify({id,method,input})));
        if (reply.error) throw new Error(reply.error);
        return reply.value;
      }
    }),
    settings: Object.freeze(Object.fromEntries(['string', 'boolean', 'number'].map(type => [
      'get' + type[0].toUpperCase() + type.slice(1),
      key => {
        const result = JSON.parse(readSetting(key));
        if (result.error) throw new Error(result.error);
        if (typeof result.value !== type) throw new Error('Setting has a different type: ' + key);
        return result.value;
      }
    ]))),
    ui: Object.freeze({ notify(message) {
      const error = notify(message);
      if (error) throw new Error(error);
    } }),
  });
  const exports = {};
  const module = { exports };
  const ownProperty = Object.getOwnPropertyDescriptor;
  const hasOwn = Object.hasOwn;
  const apply = Reflect.apply;
  function ownValue(object, name) {
    const descriptor = ownProperty(object, name);
    return descriptor && hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  }
  return {
    activate(code) {
      const entry = new Function('exports', 'module', code);
      entry(exports, module);
      const plugin = ownValue(module.exports, 'default');
      if (!plugin || typeof plugin !== 'object') throw new Error('Export a default plugin object');
      const activate = ownValue(plugin, 'activate');
      if (typeof activate !== 'function') throw new Error('The plugin must define an activate function');
      const result = apply(activate, plugin, [zds]);
      activating = false;
      if (result && typeof result.then === 'function') throw new Error('Async activation is not supported yet');
    },
    invoke(index, argument) {
      const result = argument === undefined
        ? apply(callbacks[index], undefined, [])
        : apply(callbacks[index], undefined, [JSON.parse(argument)]);
      if (result && typeof result.then === 'function') throw new Error('Async commands are not supported yet');
      if (argument === undefined) return;
      const reply = JSON.stringify(result);
      if (typeof reply !== 'string' || reply.length > 262144) throw new Error('Invalid or oversized plugin reply');
      return reply;
    }
  };
})
`

/** Each generation owns a separate Wasm module, bounded heap, and guest handles. No browser or Node globals are injected. */
export async function createPluginRuntime(
  access: PluginAccess,
  notify: (message: string) => void,
  readSetting: ReadPluginSetting = (key, contributions) =>
    readPluginSetting(contributions, key),
  broker?: Broker
): Promise<PluginRuntime | Error> {
  const { source, allows } = access
  let vm: QuickJSContext | undefined
  let bridge: QuickJSHandle | undefined
  let active = false
  let disposed = false
  let deadline = 0
  let notifications = 0
  let callsLeft = 0
  const contributions: GuestContribution[] = []
  let callbackPermissions: Set<PluginPermission> | undefined
  const dispose = () => {
    if (disposed) return
    disposed = true
    active = false
    bridge?.dispose()
    vm?.dispose()
  }
  try {
    const module = await newQuickJSWASMModuleFromVariant(variant)
    vm = module.newContext()
    const context = vm
    context.runtime.setMemoryLimit(8 * 1024 * 1024)
    context.runtime.setMaxStackSize(256 * 1024)
    context.runtime.setInterruptHandler(() => disposed || Date.now() > deadline)
    const readResult = (result: ReturnType<QuickJSContext['evalCode']>) => {
      if (result.error) {
        const message = context.getProp(result.error, 'message')
        const error = new Error(
          context.typeof(message) === 'string'
            ? context.getString(message)
            : 'Plugin execution failed'
        )
        message.dispose()
        result.error.dispose()
        return error
      }
      result.value.dispose()
      return undefined
    }
    const publish = context.newFunction('publish', (message) => {
      if (active || contributions.length >= 32)
        return context.newString('Contribution limit exceeded')
      if (context.typeof(message) !== 'string')
        return context.newString('Expected a contribution message')
      const json = context.getString(message)
      if (json.length > 16_000)
        return context.newString('Contribution is too large')
      let value: unknown
      try {
        value = JSON.parse(json, (_key, item: unknown) => {
          if (
            item &&
            typeof item === 'object' &&
            '$zdsCallback' in item &&
            typeof item.$zdsCallback === 'number'
          )
            return bindCallback(item.$zdsCallback)
          return item
        })
      } catch {
        return context.newString('Invalid contribution JSON')
      }
      if (
        !value ||
        typeof value !== 'object' ||
        !('kind' in value) ||
        typeof value.kind !== 'string' ||
        !('definition' in value)
      ) {
        return context.newString('Invalid contribution')
      }
      if (!isContributionKind(value.kind))
        return context.newString('Unknown API v1 contribution')
      contributions.push({ kind: value.kind, definition: value.definition })
    })
    const notifyFunction = context.newFunction('notify', (message) => {
      if (!active || disposed)
        return context.newString(
          'Notifications are available only to active commands'
        )
      callbackPermissions?.add('ui.notify')
      if (!allows('ui.notify'))
        return context.newString('Permission denied: ui.notify')
      if (context.typeof(message) !== 'string')
        return context.newString('Expected notification text')
      const text = context.getString(message)
      if (text.length > 1_000)
        return context.newString('Notification exceeds 1000 characters')
      if (++notifications > 10)
        return context.newString('Notification limit exceeded')
      try {
        notify(text)
      } catch {
        return context.newString('Notification failed')
      }
    })
    const getSetting = context.newFunction('readSetting', (key) => {
      if (disposed || context.typeof(key) !== 'string')
        return context.newString(
          JSON.stringify({ error: 'Expected a local setting key.' })
        )
      try {
        const name = context.getString(key)
        if (name.length > 64)
          return context.newString(
            JSON.stringify({ error: 'Expected a local setting key.' })
          )
        const value = readSetting(name, contributions)
        return context.newString(
          JSON.stringify(isErr(value) ? { error: value.message } : { value })
        )
      } catch {
        return context.newString(
          JSON.stringify({ error: 'Cannot read this setting.' })
        )
      }
    })
    const dispatch = context.newFunction('dispatch', (message) => {
      const fail = (error: string) =>
        context.newString(JSON.stringify({ error }))
      callbackPermissions?.add('plugin.call')
      if (
        !active ||
        disposed ||
        !broker ||
        callsLeft-- <= 0 ||
        Date.now() > deadline ||
        !allows('plugin.call')
      )
        return fail(
          'Calls require an approved installed command with calls remaining.'
        )
      try {
        if (context.typeof(message) !== 'string')
          return fail('Invalid request.')
        const json = context.getString(message)
        if (json.length > 16000) return fail('Request too large.')
        const reply = broker(JSON.parse(json), source)
        return isErr(reply)
          ? fail(reply.message)
          : context.newString(JSON.stringify(reply))
      } catch {
        return fail('Plugin call failed.')
      }
    })
    deadline = Date.now() + 100
    const makeBridge = context.evalCode(bootstrap)
    if (makeBridge.error) {
      publish.dispose()
      notifyFunction.dispose()
      dispatch.dispose()
      getSetting.dispose()
      const error = readResult(makeBridge)
      dispose()
      return error ?? new Error('Plugin bootstrap failed')
    }
    const made = context.callFunction(
      makeBridge.value,
      context.undefined,
      publish,
      notifyFunction,
      getSetting,
      dispatch
    )
    dispatch.dispose()
    makeBridge.value.dispose()
    publish.dispose()
    notifyFunction.dispose()
    getSetting.dispose()
    if (made.error) {
      const error = readResult(made)
      dispose()
      return error ?? new Error('Plugin bridge failed')
    }
    bridge = made.value
    const activate = context.getProp(bridge, 'activate')
    const code = context.newString(source.javascript)
    const activation = context.callFunction(activate, bridge, code)
    activate.dispose()
    code.dispose()
    if (activation.error) {
      const error = readResult(activation)
      dispose()
      return error ?? new Error('Plugin activation failed')
    }
    activation.value.dispose()
    const serving = source.manifest.permissions.permissions.some(
      (permission) => permission === 'plugin.serve'
    )
    const services =
      serving && allows('plugin.serve')
        ? registerServices(source.manifest, contributions)
        : undefined
    if (
      isErr(services) ||
      (!services &&
        (serving || contributions.some((c) => c.kind === 'service')))
    ) {
      dispose()
      return isErr(services)
        ? services
        : new Error('Answering requests requires approval.')
    }
    active = true
    return {
      source,
      allows,
      pluginName: source.manifest.name,
      services,
      contributions: services ? [] : contributions,
      dispose,
    }

    function bindCallback(callback: number) {
      const observed = signal<readonly PluginPermission[] | undefined>(
        undefined
      )
      const run = () => {
        callsLeft = 4
        try {
          const result = call()
          return isErr(result) ? result : undefined
        } finally {
          callsLeft = 0
        }
      }
      const request = (input: Record<string, unknown>) => {
        const argument = JSON.stringify(input)
        if (argument.length > 262144)
          return new Error('Plugin input is too large')
        const result = call(argument)
        return result ?? new Error('Expected a plugin reply')
      }
      return new PluginCallback(run, observed, request)

      function call(input?: string): { value: unknown } | Error | undefined {
        if (disposed) return new Error('Plugin instance has stopped')
        notifications = 0
        deadline = Date.now() + 100
        const fn = context.getProp(bridge!, 'invoke')
        const argument = context.newNumber(callback)
        // Publish observations after guest execution, and keep nested host calls
        // associated with the callback that made them.
        const previous = callbackPermissions
        const requested = new Set<PluginPermission>()
        callbackPermissions = requested
        const inputHandle =
          input === undefined ? undefined : context.newString(input)
        try {
          const result = context.callFunction(
            fn,
            bridge!,
            argument,
            ...(inputHandle ? [inputHandle] : [])
          )
          if (!inputHandle || result.error) return readResult(result)
          try {
            if (context.typeof(result.value) !== 'string')
              return new Error('Invalid plugin reply')
            const json = context.getString(result.value)
            if (json.length > 262144)
              return new Error('Plugin reply is too large')
            return { value: JSON.parse(json) }
          } catch {
            return new Error('Invalid plugin reply')
          } finally {
            result.value.dispose()
          }
        } finally {
          callbackPermissions = previous
          argument.dispose()
          inputHandle?.dispose()
          fn.dispose()
          const prior = observed.peek()
          if (
            !disposed &&
            (!prior || [...requested].some((p) => !prior.includes(p)))
          ) {
            observed.value = [...new Set([...(prior ?? []), ...requested])]
          }
        }
      }
    }
  } catch (cause) {
    dispose()
    return new Error(
      `Plugin runtime failed: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}
