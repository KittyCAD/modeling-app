import { deferOperation } from '@src/lib/commands/operation'
import {
  formatDocument,
  jumpToDefinition,
  LSPPlugin,
  renameSymbol,
} from '@codemirror/lsp-client'
import { type EditorView, ViewPlugin } from '@codemirror/view'
import {
  provideCommand,
  provideCommandScope,
  type CommandScopeService,
} from '@src/registry/contracts/commands'
import { provideKeymapItem } from '@src/registry/contracts/keymap'

const actions = [
  {
    id: 'zds.lsp.rename',
    title: 'Rename symbol',
    key: 'shift+f2',
    capability: 'renameProvider',
    run: renameSymbol,
  },
  {
    id: 'zds.lsp.definition',
    title: 'Go to definition',
    key: 'f12',
    capability: 'definitionProvider',
    run: jumpToDefinition,
  },
  {
    id: 'zds.lsp.format',
    title: 'Format document',
    key: 'alt+shift+f',
    capability: 'documentFormattingProvider',
    run: formatDocument,
  },
] as const

/** A server can restart or lose a capability while its Code surface keeps focus. */
export function languageCommands(
  scopes: () => CommandScopeService | undefined
) {
  let focused: EditorView | undefined
  function available(view: EditorView, action: (typeof actions)[number]) {
    return (
      view.hasFocus &&
      (action.run === jumpToDefinition || !view.state.readOnly) &&
      !!LSPPlugin.get(view)?.client.serverCapabilities?.[action.capability]
    )
  }
  function refresh(view: EditorView) {
    if (!view.hasFocus && focused !== view) return
    focused = view.hasFocus ? view : undefined
    for (const action of actions) {
      if (available(view, action)) scopes()?.applyScope(action.id)
      else scopes()?.removeScope(action.id)
    }
  }
  const focus = ViewPlugin.define(
    (view) => {
      // Changing CodeMirror phrases rebuilds plugins without a new focus event.
      refresh(view)
      return {
        update(update) {
          if (
            update.focusChanged ||
            update.transactions.some((tr) => tr.reconfigured)
          )
            refresh(view)
        },
        destroy() {
          if (focused !== view) return
          focused = undefined
          for (const action of actions) scopes()?.removeScope(action.id)
        },
      }
    },
    {
      eventHandlers: {
        focus(_event, view) {
          refresh(view)
        },
        blur(_event, view) {
          refresh(view)
        },
      },
    }
  )
  return {
    focus,
    items: actions.flatMap((action) => [
      provideCommandScope({
        id: action.id,
        displayName: action.title,
        priority: 1100,
        userEditable: false,
      }),
      provideCommand({
        id: action.id,
        name: action.id,
        groupId: 'lsp',
        displayName: action.title,
        scopes: [action.id],
        hideFromSearch: true,
        needsReview: false,
        operation: deferOperation(() => {
          if (focused && available(focused, action)) action.run(focused)
        }),
      }),
      provideKeymapItem({
        id: action.id,
        command: action.id,
        title: action.title,
        source: 'Language server',
        keystrokes: [action.key],
        when: [action.id],
        ...(action.run === formatDocument
          ? { hidden: true, userBindingCommand: 'zds.editor.format' }
          : {}),
      }),
    ]),
  }
}
