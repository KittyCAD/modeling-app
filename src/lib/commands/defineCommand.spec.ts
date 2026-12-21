import { deferOperation } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { describe, expect, test, vi } from 'vitest'

import type { CommandSetConfig } from '@src/lib/commandTypes'
import { defineCommand } from '@src/lib/commands/defineCommand'
import {
  GLOBAL_COMMAND_SCOPES,
  MODE_SKETCH_SOLVE_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'

type TestSource = {
  id: string
  event: { type: string }
  context: Record<string, never>
}
type TestCommandSchema = {
  Available: Record<string, never>
  Experimental: Record<string, never>
  Deprecated: Record<string, never>
  ManyCommands: Record<string, never>
  WithArguments: {
    availableArg?: string
    experimentalArg?: string
    deprecatedArg?: string
  }
}

const commandBarConfig = {
  Available: {
    description: 'Available command',
  },
  Experimental: {
    description: 'Experimental command',
    status: 'experimental',
  },
  Deprecated: {
    description: 'Deprecated command',
    status: 'deprecated',
  },
  ManyCommands: [
    {
      displayName: 'Experimental child',
      description: 'Experimental child command',
      status: 'experimental',
    },
    {
      displayName: 'Available child',
      description: 'Available child command',
      scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
    },
  ],
  WithArguments: {
    description: 'Command with arguments',
    args: {
      availableArg: {
        inputType: 'string',
        required: false,
        documentation: 'Reference documentation.',
      },
      experimentalArg: {
        inputType: 'string',
        required: false,
        status: 'experimental',
      },
      deprecatedArg: {
        inputType: 'string',
        required: false,
        status: 'deprecated',
      },
    },
  },
} satisfies CommandSetConfig<TestSource, TestCommandSchema>

describe('defineCommand', () => {
  test('preserves text validation when constructing runtime commands', () => {
    const validation = vi.fn(async () => true)
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'WithArguments',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig: {
        WithArguments: {
          args: {
            availableArg: { inputType: 'text', required: true, validation },
          },
        },
      },
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })
    expect(command).toMatchObject({ args: { availableArg: { validation } } })
  })
  test('honors command availability using the provided inputs', () => {
    const target = signal({})

    const available = vi.fn(() => false)
    const createCommand = () =>
      defineCommand<TestSource, TestCommandSchema>({
        reviewInputs: undefined,
        groupId: 'test',
        type: 'Available',

        operation: deferOperation(vi.fn()),
        target,
        commandBarConfig: { Available: { available } },
        defaultScopes: GLOBAL_COMMAND_SCOPES,
      })

    expect(createCommand()).toBeNull()
    available.mockReturnValue(true)
    expect(createCommand()).toMatchObject({ name: 'Available' })
    expect(available).toHaveBeenLastCalledWith(target.peek())
  })

  test('defaults missing descriptions while preserving overrides, including command arrays', () => {
    const target = signal({})
    const configs = {
      Available: {},
      ManyCommands: [{}, { description: 'Custom' }, { description: '' }],
    } satisfies CommandSetConfig<TestSource, TestCommandSchema>
    const props = {
      reviewInputs: undefined,
      groupId: 'test',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig: configs,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
      getDefaultDescription: (type: string) => `Default ${type}`,
    }

    const command = defineCommand<TestSource, TestCommandSchema>({
      ...props,
      type: 'Available',
    })
    const commands = defineCommand<TestSource, TestCommandSchema>({
      ...props,
      type: 'ManyCommands',
    })

    expect(command).toMatchObject({ description: 'Default Available' })
    expect(commands).toMatchObject([
      { description: 'Default ManyCommands' },
      { description: 'Custom' },
      { description: '' },
    ])
  })

  test('hides experimental commands by default', () => {
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'Experimental',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })

    expect(command).toBeNull()
  })

  test('keeps experimental commands when enabled', () => {
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'Experimental',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
      showExperimentalCommands: true,
    })

    expect(command).toMatchObject({
      name: 'Experimental',
      status: 'experimental',
    })
  })

  test('keeps deprecated commands visible by default', () => {
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'Deprecated',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })

    expect(command).toMatchObject({
      name: 'Deprecated',
      status: 'deprecated',
      scopes: GLOBAL_COMMAND_SCOPES,
    })
  })

  test('passes experimental visibility into command arrays', () => {
    const target = signal({})

    const commands = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'ManyCommands',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })

    expect(commands).toEqual([
      expect.objectContaining({
        name: 'ManyCommands',
        displayName: 'Available child',
        scopes: [MODE_SKETCH_SOLVE_COMMAND_SCOPE],
      }),
    ])
  })

  test('preserves metadata while hiding experimental arguments by default', () => {
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'WithArguments',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
    })

    expect(command).toMatchObject({
      args: {
        availableArg: {
          hidden: undefined,
          documentation:
            commandBarConfig.WithArguments.args.availableArg.documentation,
        },
        deprecatedArg: {
          hidden: undefined,
          status: 'deprecated',
        },
        experimentalArg: {
          hidden: true,
          status: 'experimental',
        },
      },
    })
  })

  test('keeps experimental arguments visible when enabled', () => {
    const target = signal({})

    const command = defineCommand<TestSource, TestCommandSchema>({
      reviewInputs: undefined,
      groupId: 'test',
      type: 'WithArguments',

      operation: deferOperation(vi.fn()),
      target,
      commandBarConfig,
      defaultScopes: GLOBAL_COMMAND_SCOPES,
      showExperimentalCommands: true,
    })

    expect(command).toMatchObject({
      args: {
        availableArg: {
          hidden: undefined,
        },
        experimentalArg: {
          hidden: undefined,
          status: 'experimental',
        },
      },
    })
  })
})
