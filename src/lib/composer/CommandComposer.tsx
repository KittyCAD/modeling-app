import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import type { Command } from '@src/lib/commandTypes'
import { Composer, type Props } from '@src/lib/composer/Composer'
import { commandBehavior } from '@src/lib/composer/registry/commands'
import {
  composerControlsFacet,
  composerBehaviorsFacet,
} from '@src/lib/composer/registry/contract'
import { useMemo } from 'react'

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
  const contributed = registry.observe(composerBehaviorsFacet).value
  return (
    <Composer
      surface={inline ? 'inline' : 'palette'}
      label="Composer"
      placeholder="Search commands"
      behaviors={[behavior, ...contributed]}
      testId={inline ? undefined : 'cmd-bar-search'}
      onClose={inline ? undefined : () => commands.send({ type: 'Close' })}
      {...props}
      controls={[
        ...registry.observe(composerControlsFacet).value,
        ...(props.controls ?? []),
      ]}
    />
  )
}
