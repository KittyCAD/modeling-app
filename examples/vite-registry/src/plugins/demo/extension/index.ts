import type { WorkspaceExtension } from '../../../workspace/extension-api.ts'
import { name, engine } from './labels.ts'

export const activate: WorkspaceExtension['activate'] = ({ factory, contribute, contributeFrom, settings, workspace }) => {
  const details = factory({
    create: () => ({ exports: { name, engine } }),
  })

  const showStatus = {
    id: 'demo.show-status',
    group: 'Demo extension',
    label: 'Show demo status',
    defaultValue: true,
  }
  const visible = settings.observe(showStatus)

  return factory({
    dependencies: { details },
    create: ({ details }) => ({
      exports: undefined,
      items: [
        contribute(workspace.header, { id: 'demo-extension', label: details.name, order: 50 }),
        contribute(workspace.settings, showStatus),
        contribute(workspace.areaTypes, {
          id: 'demo-extension', label: details.name,
          mount(host: HTMLElement) {
            const status = document.createElement('p')
            status.className = 'layout-area-info'
            status.textContent = details.engine
            host.append(status)
          },
        }),
        contributeFrom(workspace.status, () => ({
          id: 'demo-engine',
          label: details.engine,
          appearance: 'active' as const,
          hidden: !visible.value,
          order: 50,
        })),
        contributeFrom(workspace.commands, () => ({
          id: 'demo.status',
          title: visible.value ? 'Hide demo status' : 'Show demo status',
          run: () => settings.set(showStatus, !visible.peek()),
        })),
      ],
    }),
  })
}
