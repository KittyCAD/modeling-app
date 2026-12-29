import { Menu } from '@headlessui/react'

import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'

export type FeatureTreeAction = 'parameter.create' | 'Import'
export function FeatureTreeMenu({
  choose,
}: {
  choose: (name: FeatureTreeAction) => void
}) {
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
