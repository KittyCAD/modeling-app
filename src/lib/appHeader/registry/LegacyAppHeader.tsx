import { AppHeader, type AppHeaderProps } from '@src/lib/appHeader/AppHeader'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import { useApp } from '@src/lib/boot'

export function LegacyAppHeader(props: AppHeaderProps) {
  const { registry } = useApp()
  return (
    <AppHeader
      {...props}
      items={{
        start: registry.observe(appHeaderStartItemsFacet),
        end: registry.observe(appHeaderEndItemsFacet),
      }}
    />
  )
}
