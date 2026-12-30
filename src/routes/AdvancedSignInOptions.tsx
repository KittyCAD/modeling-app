import { Combobox, Popover, RadioGroup } from '@headlessui/react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import {
  ZOO_DOMAIN_STAGING,
  ZOO_DOMAIN_REGULATED,
  ZOO_DOMAIN_PRODUCTION,
} from '@src/lib/constants'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { useState } from 'react'

export const AdvancedSignInOptions = ({
  selectedEnvironment,
  setSelectedEnvironment,
  onEnvironmentCommit,
}: {
  selectedEnvironment: string
  setSelectedEnvironment: (environment: string) => void
  onEnvironmentCommit: (environment: string) => void
}) => {
  const [showCustomInput, setShowCustomInput] = useState(false)
  return (
    <Popover className="w-full">
      <Popover.Button
        className={getActionButtonClasses({
          variant: 'ghost',
          size: 'sm',
          className: 'w-full',
        })}
        data-testid="project-sidebar-toggle"
        aria-label={`Choose environment, ${selectedEnvironment}`}
      >
        <span className="text-2">Environment</span>
        <span className="truncate" data-testid="app-header-file-name">
          {selectedEnvironment || 'Choose environment'}
        </span>
        <CustomIcon
          name="caretDown"
          className="ui-open:rotate-180"
          aria-hidden="true"
        />
      </Popover.Button>
      <Popover.Panel className="mt-1 rounded-lg border b-4/50 p-2 text-sm">
        <RadioGroup
          value={selectedEnvironment}
          onChange={(value: string) => {
            setSelectedEnvironment(value)
            onEnvironmentCommit(value)
          }}
          aria-label="Supported domains"
        >
          {[
            ZOO_DOMAIN_PRODUCTION,
            ZOO_DOMAIN_REGULATED,
            ZOO_DOMAIN_STAGING,
          ].map((domain) => (
            <RadioGroup.Option
              key={domain}
              value={domain}
              className={({ checked }) =>
                `flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 hover:bg-3 focus-visible:outline-2 ${checked ? 'bg-2' : ''}`
              }
            >
              {({ checked }) => (
                <>
                  <RadioGroup.Label>{domain}</RadioGroup.Label>
                  {checked && (
                    <CustomIcon
                      name="checkmark"
                      className="h-4 w-4 text-primary"
                      aria-hidden="true"
                    />
                  )}
                </>
              )}
            </RadioGroup.Option>
          ))}
        </RadioGroup>
        <ActionButton
          Element="button"
          variant="ghost"
          aria-expanded={showCustomInput}
          onClick={() => setShowCustomInput((show) => !show)}
        >
          Advanced options{' '}
          <CustomIcon
            name="caretDown"
            className={showCustomInput ? 'rotate-180' : ''}
            aria-hidden="true"
          />
        </ActionButton>
        {showCustomInput && (
          <Combobox
            value={selectedEnvironment}
            onChange={setSelectedEnvironment}
          >
            <Combobox.Label className="block px-2 text-xs text-2">
              Domain
            </Combobox.Label>
            <Combobox.Input
              {...noAutofillInputProps}
              className="mt-1 h-8 w-full rounded-md bg-2 px-2 text-sm text-default"
              placeholder="auto"
              onChange={(event) => setSelectedEnvironment(event.target.value)}
              onBlur={(event) => onEnvironmentCommit(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter')
                  onEnvironmentCommit(event.currentTarget.value)
              }}
            />
          </Combobox>
        )}
      </Popover.Panel>
    </Popover>
  )
}
