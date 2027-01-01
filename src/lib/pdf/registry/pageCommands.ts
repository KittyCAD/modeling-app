import { effect, signal, untracked, type Signal } from '@preact/signals-core'
import { factory } from 'plankton'
import { deferOperation } from '@src/lib/commands/operation'
import {
  observations as commandInputs,
  provideCommand,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

export type PdfNavigation = {
  page: Signal<number>
  numPages: number
}

const scope = 'pdf.focused'

export const pageCommands = factory({
  dependencies: { commands: commandInputs },
  create: ({ commands }) => {
    const focused = signal<PdfNavigation>()
    function pageCommand(
      id: string,
      title: string,
      step: number,
      keys: string[]
    ) {
      const available = (view: PdfNavigation) => {
        const next = view.page.value + step
        return next >= 1 && next <= view.numPages
      }
      return [
        provideCommand({
          id,
          name: id,
          groupId: 'pdf',
          displayName: title,
          needsReview: false,
          hideFromSearch: true,
          scopes: [scope],
          get disabled() {
            return !focused.value || !available(focused.value)
          },
          operation: deferOperation(() => {
            const view = focused.peek()
            if (view && available(view)) view.page.value += step
          }),
        }),
        ...keys.map((key) =>
          provideKeymapItem({
            id: `${id}.${key}`,
            command: id,
            title,
            source: 'PDF',
            keystrokes: [key],
            when: [scope],
          })
        ),
      ]
    }
    return {
      exports: focused,
      items: [
        provideCommandScope({
          id: scope,
          displayName: 'PDF focused',
          priority: 1200,
          userEditable: false,
        }),
        ...pageCommand('pdf.previousPage', 'Previous PDF page', -1, [
          'pageup',
          'arrowleft',
        ]),
        ...pageCommand('pdf.nextPage', 'Next PDF page', 1, [
          'pagedown',
          'arrowright',
        ]),
      ],
      start: () =>
        effect(() => {
          const scopes = commands.commandScopeService.current.value
          if (!scopes || !focused.value) return
          untracked(() => scopes.applyScope(scope))
          return () => untracked(() => scopes.removeScope(scope))
        }),
    }
  },
})
