import { selectCommand } from '@src/lib/commandUtils'
import { Menu } from '@headlessui/react'

import { useApp } from '@src/lib/boot'

import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'

export const FeatureTreeMenu = ({ activate }: { activate?: () => void }) => {
  const { commands } = useApp()
  function choose(name: 'parameter.create' | 'Import') {
    // The Feature Tree has focus. Opening the palette makes the visible
    // Modeling scene's commands available before the lookup.
    activate?.()
    commands.send({ type: 'Open' })
    selectCommand(commands, { groupId: 'code', name })
  }
  return (
    <HeaderMenu buttonLabel="Feature Tree menu">
      <Menu.Item>
        <button
          type="button"
          onClick={() => choose('parameter.create')}
          className="menuButton"
        >
          <span>Create parameter</span>
        </button>
      </Menu.Item>
      <Menu.Item>
        <button
          type="button"
          onClick={() => choose('Import')}
          className="menuButton"
        >
          <span>Import from a file</span>
        </button>
      </Menu.Item>
    </HeaderMenu>
  )
}
