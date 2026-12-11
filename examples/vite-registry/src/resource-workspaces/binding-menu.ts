import { appendBindingPicker } from '../file-system/binding-picker.ts'
import type { FileOperations, FileSystemService } from '../file-system/contract.ts'
import { bindArea } from '../layout/contract.ts'
import { menuButton } from '../layout/menu.ts'
import type { GlobalWorkspace, WorkspaceInstance } from '../layout/model.ts'
import { createBindingMenu } from '../layout/scope-menu.ts'
import type { createResourceNavigation } from './navigation.ts'

export function createWorkspaceBindingMenu(
  instance: WorkspaceInstance,
  global: GlobalWorkspace,
  pickersHost: HTMLElement,
  operations: () => FileOperations,
  filesystem: () => FileSystemService,
  report: (error: unknown) => void,
  navigation?: ReturnType<typeof createResourceNavigation>,
) {
  const binding = bindArea(instance, global, instance.scope)
  const menu = createBindingMenu('Workspace scope', binding)
  if (!navigation) return menu
  const tabs = navigation

  function run(operation: () => Promise<void>) {
    menu.finish()
    void operation().catch(report)
  }

  const current = instance.scope === 'global' ? undefined : instance.resource
  const folder = current?.kind === 'file' ? current.folder : current
  let clear: HTMLButtonElement | undefined
  if (current) {
    clear = menuButton('Clear binding', () => run(() => tabs.clearBinding(instance.id)))
    const parent = current.kind === 'file' ? current.folder : undefined
    clear.title = parent ? `Return to ${parent.name}` : 'Return to Global scope'
    clear.setAttribute('aria-label', 'Clear binding')
    const destination = document.createElement('small')
    destination.textContent = parent?.name ?? 'Global'
    destination.setAttribute('aria-hidden', 'true')
    clear.append(destination)
  }

  appendBindingPicker({
    panel: menu.panel, pickersHost, operations, filesystem, selection: 'either', folder, current, clear, report,
    onChoose: (resource) => run(() => tabs.rebind(instance.id, resource)),
  })
  return menu
}
