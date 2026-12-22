import type { Props } from '@src/lib/composer/Composer'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { CommandComposer } from '@src/lib/composer/CommandComposer'
import { paletteCommands } from '@src/lib/commands/paletteCommands'

export default function Inline(props: Partial<Omit<Props, 'behaviors'>>) {
  useSignals()
  const { commands, registry } = useApp()
  const state = commands?.useState()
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
        options={state ? paletteCommands(registry, state.context.commands) : []}
        {...props}
      />
    </section>
  )
}
