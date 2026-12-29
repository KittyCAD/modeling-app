import { PluginCallback } from '@src/lib/personalPlugins/callback'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSHandle,
} from 'quickjs-emscripten-core'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import { isErr } from '@src/lib/trap'

/** The host knows how to route this message. Each adapter still has to parse its definition. */
export interface GuestContribution {
  kind: string
  definition: unknown
}

export interface PluginRuntime {
  contributions: readonly GuestContribution[]
  dispose: () => void
}

// This string runs inside QuickJS before the plugin module. The closure keeps
// the host functions and callback table private. The plugin gets the frozen
// zds object and can call its methods with arbitrary JavaScript values.
const bootstrap = `
((publish, notify) => {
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
    invoke(index) {
      const result = apply(callbacks[index], undefined, []);
      if (result && typeof result.then === 'function') throw new Error('Async commands are not supported yet');
    }
  };
})
`

/**
 * Give each activation its own QuickJS instance. A plugin can change globals
 * and built-ins there without changing the next activation or another plugin.
 * The bootstrap captures the built-ins it relies on before running user code.
 * It reads exports through own data descriptors to avoid invoking getters or
 * accepting an activate function inherited from a modified prototype.
 */
export async function createPluginRuntime(
  source: PluginSource,
  grants: ReadonlySet<string>,
  notify: (message: string) => void
): Promise<PluginRuntime | Error> {
  let vm: QuickJSContext | undefined
  let bridge: QuickJSHandle | undefined
  let active = false
  let disposed = false
  let deadline = 0
  let notifications = 0
  const contributions: GuestContribution[] = []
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
    // Guest code runs on the renderer thread. Limit recursion and allocation,
    // and let QuickJS interrupt long loops. These limits apply per runtime.
    // They do not bound the work ZDS does when it receives a message.
    context.runtime.setMemoryLimit(8 * 1024 * 1024)
    context.runtime.setMaxStackSize(256 * 1024)
    context.runtime.setInterruptHandler(() => disposed || Date.now() > deadline)
    // A guest can throw an arbitrary value. Copy a string message if available
    // and release the handles here so callers never retain guest objects.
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
    // Collect contributions during activation. A plugin that fails halfway
    // through must leave no commands in the palette. Limit both the number of
    // messages and their length before parsing them in ZDS.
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
        // The bootstrap reserves $zdsCallback for functions it stored. Bind each
        // marker here while the owning VM is known. An adapter should never have
        // to look up a number in whichever plugin happens to be running later.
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
      contributions.push({ kind: value.kind, definition: value.definition })
    })
    // Check at the point where ZDS would display a message. An activation can
    // register a command without permission to notify. Even approved plugins
    // must wait until activation finishes. Limit output per command invocation.
    const notifyFunction = context.newFunction('notify', (message) => {
      if (!active || disposed)
        return context.newString(
          'Notifications are available only to active commands'
        )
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
    deadline = Date.now() + 100
    const makeBridge = context.evalCode(bootstrap)
    if (makeBridge.error) {
      publish.dispose()
      notifyFunction.dispose()
      const error = readResult(makeBridge)
      dispose()
      return error ?? new Error('Plugin bootstrap failed')
    }
    const made = context.callFunction(
      makeBridge.value,
      context.undefined,
      publish,
      notifyFunction
    )
    makeBridge.value.dispose()
    publish.dispose()
    notifyFunction.dispose()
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
    active = true
    return {
      contributions,
      dispose,
    }

    // A caller may still hold a command after the palette removes it. Check
    // disposal before touching any handles, even if the replacement uses the
    // same command ID and callback index.
    function bindCallback(callback: number) {
      const run = () => {
        if (disposed) return new Error('Plugin instance has stopped')
        notifications = 0
        deadline = Date.now() + 100
        const fn = context.getProp(bridge!, 'invoke')
        const argument = context.newNumber(callback)
        const result = readResult(context.callFunction(fn, bridge!, argument))
        argument.dispose()
        fn.dispose()
        return result
      }
      return new PluginCallback(run)
    }
  } catch (cause) {
    dispose()
    return new Error(
      `Plugin runtime failed: ${isErr(cause) ? cause.message : String(cause)}`
    )
  }
}
