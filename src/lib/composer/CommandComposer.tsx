import { useApp } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import { Composer, type Props } from '@src/lib/composer/Composer'
import { composerBehaviorsFacet } from '@src/lib/composer/registry/contract'
import { commandBehavior } from '@src/lib/composer/registry/commands'

export function CommandComposer({
  options,
  inline = false,
  ...props
}: { options: Command[]; inline?: boolean } & Partial<
  Omit<Props, 'behaviors'>
>) {
  useSignals()
  const { commands, registry } = useApp()
  const behavior = useMemo(
    () =>
      commandBehavior(options, (command) => {
        if (inline) commands.send({ type: 'Open' })
        commands.send({ type: 'Select command', data: { command } })
      }),
    [commands, inline, options]
  )
  const contributed = registry?.observe(composerBehaviorsFacet).value ?? []
  return (
    <Composer
      surface={inline ? 'inline' : 'palette'}
      label="Composer"
      placeholder="Search commands or ask Zookeeper"
      autoFocus={!inline}
      behaviors={[behavior, ...contributed]}
      testId={inline ? undefined : 'cmd-bar-search'}
      onClose={inline ? undefined : () => commands.send({ type: 'Close' })}
      {...props}
    />
  )
}
