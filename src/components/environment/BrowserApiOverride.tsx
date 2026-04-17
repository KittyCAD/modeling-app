import { ActionButton } from '@src/components/ActionButton'
import {
  getBrowserApiOverrideDomain,
  readBrowserApiSubdomain,
  saveBrowserApiSubdomain,
} from '@src/env'
import { useState } from 'react'

export function BrowserApiOverride() {
  const [subdomain, setSubdomain] = useState(readBrowserApiSubdomain)
  const [error, setError] = useState<string>()
  if (!getBrowserApiOverrideDomain()) return null

  const applyOverride = (value: string) => {
    const result = saveBrowserApiSubdomain(value)
    if (result instanceof Error) {
      setError(result.message)
      return
    }
    window.location.reload()
  }

  return (
    <form
      className="mt-4 flex max-w-md flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        applyOverride(subdomain)
      }}
    >
      <label htmlFor="api-override" className="text-sm text-default">
        API override
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="api-override"
          className="min-w-0 flex-1 rounded border border-solid border-chalkboard-30 bg-bg-2 px-2 py-1 text-sm text-default dark:border-chalkboard-70"
          value={subdomain}
          placeholder="API hostname or subdomain"
          autoComplete="off"
          onChange={(event) => {
            setSubdomain(event.currentTarget.value)
            setError(undefined)
          }}
        />
        <ActionButton Element="button" type="submit" tabIndex={0}>
          Apply
        </ActionButton>
        {readBrowserApiSubdomain() && (
          <ActionButton
            Element="button"
            type="button"
            tabIndex={0}
            onClick={() => applyOverride('')}
          >
            Clear API override
          </ActionButton>
        )}
      </div>
      {error ? (
        <p
          role="alert"
          className="text-sm text-destroy-80 dark:text-destroy-20"
        >
          {error}
        </p>
      ) : null}
    </form>
  )
}
