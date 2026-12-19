import { composerLauncherService } from '@src/lib/composer/registry/launcher'
import type { Props } from '@src/lib/composer/Composer'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { CommandComposer } from '@src/lib/composer/CommandComposer'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import {
  commandScopeService,
  commandScopesFacet,
  getCommandPaletteScopes,
  getEffectiveCommandScopeSet,
  isCommandSearchable,
} from '@src/registry/contracts/commands'

export default function Inline({
  shortcutTarget = true,
  ...props
}: Partial<Omit<Props, 'behaviors' | 'registerFocus'>> & {
  shortcutTarget?: boolean
}) {
  useSignals()
  const { commands, registry } = useApp()
  const state = commands?.useState()
  const scopes = !commands
    ? new Set<string>()
    : getEffectiveCommandScopeSet(
        getCommandPaletteScopes(
          registry?.optional(commandScopeService)?.getCurrentScopes() ?? []
        ),
        registry?.observe(commandScopesFacet).value ?? []
      )
  return (
    <section
      className={
        props.surface === 'conversation'
          ? 'w-full'
          : 'mx-auto w-full max-w-2xl py-2'
      }
    >
      <CommandComposer
        inline
        registerFocus={
          commands && shortcutTarget
            ? registry?.optional(composerLauncherService)?.attach
            : undefined
        }
        options={(state?.context.commands ?? []).filter(
          (c) => isCommandVisibleInSearch(c) && isCommandSearchable(c, scopes)
        )}
        {...props}
      />
    </section>
  )
}
