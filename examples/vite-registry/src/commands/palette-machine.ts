import { signal } from '@preact/signals-core'
import type { ReadonlySignal } from '@preact/signals-core'

type PaletteState =
  | { readonly view: 'closed' }
  | { readonly view: 'search'; readonly query: string; readonly selected: number }

type PaletteEvent =
  | { readonly type: 'toggle' | 'open' | 'close' }
  | { readonly type: 'query'; readonly value: string }
  | { readonly type: 'move'; readonly selected: number; readonly count: number; readonly by: 1 | -1 }
  | { readonly type: 'execute'; readonly id: string }

type PaletteStep =
  | { readonly kind: 'snapshot'; readonly state: PaletteState }
  | { readonly kind: 'execute'; readonly id: string }

type Actor = Generator<PaletteStep, void, PaletteEvent>

function* searching(): Actor {
  let query = ''
  let selected = 0
  while (true) {
    const event = yield { kind: 'snapshot', state: { view: 'search', query, selected } }
    switch (event.type) {
      case 'toggle':
      case 'close':
        return
      case 'query':
        query = event.value
        selected = 0
        break
      case 'move':
        selected = event.count
          ? (event.selected + event.by + event.count) % event.count
          : 0
        break
      case 'execute':
        yield { kind: 'execute', id: event.id }
        return
    }
  }
}

function* palette(): Actor {
  while (true) {
    const event = yield { kind: 'snapshot', state: { view: 'closed' } }
    if (event.type === 'toggle' || event.type === 'open') yield* searching()
  }
}

/** Yield the next snapshot and receive the next UI event, as in the generator actor example. */
export function createPaletteMachine() {
  const actor = palette()
  const initial = actor.next()
  const state = signal<PaletteState>(
    initial.value?.kind === 'snapshot' ? initial.value.state : { view: 'closed' },
  )

  const snapshot: ReadonlySignal<PaletteState> = state
  return {
    state: snapshot,
    send(event: PaletteEvent): string | undefined {
      const step = actor.next(event).value
      if (!step) return
      if (step.kind === 'snapshot') {
        state.value = step.state
        return
      }
      // Selection closes the palette before the command can open another dialog.
      const next = actor.next(event).value
      if (next?.kind === 'snapshot') state.value = next.state
      return step.id
    },
    dispose() {
      actor.return()
    },
  }
}
