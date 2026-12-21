import { invertedEffects } from '@codemirror/commands'
import { Compartment, StateEffect, Transaction } from '@codemirror/state'
import type { EditorCapability } from '@src/lib/editors/registry/contract'

/** A document capability records typed changes alongside text. Only the
 * originating binding can interpret its payload, even after another view opens. */
export function defineReversibleHistory<T>(
  descriptor: Pick<EditorCapability, 'id' | 'matches'>
) {
  const change = StateEffect.define<{
    owner: symbol
    forward: T
    backward: T
  }>()
  const compartment = new Compartment()
  const invert = invertedEffects.of((tr) =>
    tr.effects.flatMap((effect) => {
      if (!effect.is(change)) return []
      const { owner, forward, backward } = effect.value
      return [change.of({ owner, forward: backward, backward: forward })]
    })
  )
  const capability: EditorCapability = {
    ...descriptor,
    setup({ editor, onDispose }) {
      const install = (effect: StateEffect<unknown>) =>
        editor.dispatch({
          effects: effect,
          annotations: Transaction.addToHistory.of(false),
        })
      install(
        compartment.get(editor.state) === undefined
          ? StateEffect.appendConfig.of(compartment.of(invert))
          : compartment.reconfigure(invert)
      )
      onDispose(() => install(compartment.reconfigure([])))
      return undefined
    },
  }
  return {
    capability,
    bind() {
      const owner = Symbol(descriptor.id)
      return {
        record: (forward: T, backward: T) =>
          change.of({ owner, forward, backward }),
        read: (tr: Transaction) =>
          compartment.get(tr.startState) !== invert
            ? []
            : tr.effects.flatMap((effect) =>
                effect.is(change) && effect.value.owner === owner
                  ? [effect.value.forward]
                  : []
              ),
      }
    },
  }
}
