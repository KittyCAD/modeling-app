import {
  registerServices,
  type Broker,
  type Handlers,
} from '@src/lib/personalPlugins/broker'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import { signal, type ReadonlySignal } from '@preact/signals-core'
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
  kind: string
  definition: unknown
}

export interface PluginRuntime {
  services?: Handlers
  contributions: readonly GuestContribution[]
  observedPermissions: ReadonlySignal<
    ReadonlyMap<number, readonly PluginPermission[]>
  >
  hasCallback: (callback: number) => boolean
  invoke: (callback: number) => Error | undefined
  invokeData: (
    callback: number,
    input: Record<string, unknown>
  ) => { value: unknown } | Error
  dispose: () => void
}

const bootstrap = `
((publish, notify, readSetting, dispatch) => {
  const callbacks = Object.create(null);
  let callbackCount = 0;
  let activating = true;
  const zds = Object.freeze({
    contribute(kind, value) {
      if (!activating) throw new Error('Contribute only during activation');
      const definition = JSON.stringify(value, (_key, item) => {
        if (typeof item !== 'function') return item;
        if (callbackCount >= 128) throw new Error('Callback limit exceeded');
        const callback = callbackCount++;
        callbacks[callback] = item;
        return { callback };
      });
      const error = publish(JSON.stringify({ kind, definition: JSON.parse(definition) }));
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
      return callbackCount;
    },
    invoke(index, argument) {
      const result = argument === undefined
        ? callbacks[index]()
        : callbacks[index](JSON.parse(argument));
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
  source: PluginSource,
  grants: ReadonlySet<string>,
  notify: (message: string) => void,
  readSetting: ReadPluginSetting = (key, contributions) =>
    readPluginSetting(contributions, key),
  broker?: Broker
): Promise<PluginRuntime | Error> {
  let vm: QuickJSContext | undefined
  let bridge: QuickJSHandle | undefined
  let active = false
  let disposed = false
  let deadline = 0
  let notifications = 0
  let callsLeft = 0
  const contributions: GuestContribution[] = []
  const observedPermissions = signal<
    ReadonlyMap<number, readonly PluginPermission[]>
  >(new Map())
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
        value = JSON.parse(json)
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
      contributions.push({ kind: value.kind, definition: value.definition })
    })
    const notifyFunction = context.newFunction('notify', (message) => {
      if (!active || disposed)
        return context.newString(
          'Notifications are available only to active commands'
        )
      callbackPermissions?.add('ui.notify')
      if (
        !source.manifest.permissions.includes('ui.notify') ||
        !grants.has('ui.notify')
      )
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
        !source.manifest.permissions.includes('plugin.call') ||
        !grants.has('plugin.call')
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
    const callbackCount = context.getNumber(activation.value)
    activation.value.dispose()
    const hasCallback = (callback: number) =>
      Number.isInteger(callback) && callback >= 0 && callback < callbackCount
    const serving = source.manifest.permissions.includes('plugin.serve')
    const services =
      serving && grants.has('plugin.serve')
        ? registerServices(source.manifest, contributions, hasCallback)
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
      services,
      contributions: services ? [] : contributions,
      observedPermissions,
      hasCallback,
      invoke: (callback) => {
        callsLeft = 4
        try {
          const result = call(callback)
          return isErr(result) ? result : undefined
        } finally {
          callsLeft = 0
        }
      },
      invokeData: (callback, input) => {
        const argument = JSON.stringify(input)
        if (argument.length > 262144)
          return new Error('Plugin input is too large')
        const result = call(callback, argument)
        return result ?? new Error('Expected a plugin reply')
      },
      dispose,
    }

    function call(
      callback: number,
      input?: string
    ): { value: unknown } | Error | undefined {
      if (disposed) return new Error('Plugin instance has stopped')
      if (!hasCallback(callback)) return new Error('Unknown plugin callback')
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
        const observed = observedPermissions.peek()
        const prior = observed.get(callback)
        if (
          !disposed &&
          (!prior || [...requested].some((p) => !prior.includes(p)))
        ) {
          observedPermissions.value = new Map(observed).set(callback, [
            ...new Set([...(prior ?? []), ...requested]),
          ])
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
