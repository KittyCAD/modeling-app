import {
  effect,
  signal,
  untracked,
  type ReadonlySignal,
} from '@preact/signals-core'
import {
  provideCommand,
  provideCommandScope,
  type CommandScopeService,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

const actions = [
  {
    action: 'next',
    title: 'Next slide',
    keys: ['arrowright', 'arrowdown', 'pagedown', 'space'],
  },
  {
    action: 'previous',
    title: 'Previous slide',
    keys: ['arrowleft', 'arrowup', 'pageup', 'shift+space'],
  },
  { action: 'first', title: 'First slide', keys: ['home'] },
  { action: 'last', title: 'Last slide', keys: ['end'] },
] as const

export type SlideAction = (typeof actions)[number]['action']

export type SlideShortcutFocus = {
  focus: (
    deck: HTMLElement,
    target: HTMLElement,
    run: (action: SlideAction) => void
  ) => void
  blur: (deck: HTMLElement) => void
}

export function createSlideShortcuts(
  scopeService: ReadonlySignal<CommandScopeService | undefined>,
  groupId = 'markdown.slides'
) {
  const focusedScope = `${groupId}.focused`
  const spaceScope = `${groupId}.space-navigation`
  const focused = signal<{
    deck: HTMLElement
    run: (action: SlideAction) => void
    acceptsSpace: boolean
  }>()
  const focus: SlideShortcutFocus = {
    focus: (deck, target, run) => {
      focused.value = {
        deck,
        run,
        acceptsSpace: !target.closest(
          'button, a[href], summary, [role="button"]'
        ),
      }
    },
    blur: (deck) => {
      if (focused.peek()?.deck === deck) focused.value = undefined
    },
  }
  return {
    focus,
    items: [
      provideCommandScope({
        id: focusedScope,
        displayName: 'Slides view focused',
        priority: 1200,
        userEditable: false,
      }),
      provideCommandScope({
        id: spaceScope,
        displayName: 'Slides view accepts Space for navigation',
        priority: 1200,
        userEditable: false,
      }),
      ...actions.flatMap(({ action, title, keys }) => {
        const id = `${groupId}.${action}`
        return [
          provideCommand({
            id,
            name: id,
            groupId,
            displayName: title,
            description: 'Navigate the focused Markdown slide deck.',
            needsReview: false,
            scopes: [focusedScope],
            onSubmit: () => focused.peek()?.run(action),
          }),
          ...keys.map((key) =>
            provideKeymapItem({
              id: `${id}.${key}`,
              command: id,
              title,
              source: groupId,
              keystrokes: [key],
              when: [key.endsWith('space') ? spaceScope : focusedScope],
            })
          ),
        ]
      }),
    ],
    start: () => {
      const stop = [focusedScope, spaceScope].map((scope) =>
        effect(() => {
          const service = scopeService.value
          const target = focused.value
          if (
            !service ||
            !target ||
            (scope === spaceScope && !target.acceptsSpace)
          )
            return
          untracked(() => service.applyScope(scope))
          return () => untracked(() => service.removeScope(scope))
        })
      )
      return () => stop.forEach((dispose) => dispose())
    },
  }
}
