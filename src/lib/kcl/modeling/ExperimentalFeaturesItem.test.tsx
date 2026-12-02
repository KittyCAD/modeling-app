import { act, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'

it('contributes the menu to each Modeling footer and disables read-only or executing files', async () => {
  const first = modelingTestContext()
  const second = modelingTestContext()
  first.resource.runtime.fileSettings.value = {
    experimentalFeatures: { type: 'Allow' },
  }
  try {
    render(
      <>
        <ModelingStatusBar context={first.context} />
        <ModelingStatusBar context={second.context} />
      </>
    )
    const button = await screen.findByRole('button', {
      name: 'Experimental features: Allow',
    })
    expect(
      screen.queryByRole('button', { name: 'Experimental features: Deny' })
    ).toBeNull()
    expect(button).toBeEnabled()
    act(() => {
      first.editor.readOnly.value = true
    })
    expect(button).toBeDisabled()
    act(() => {
      first.editor.readOnly.value = false
      first.resource.runtime.executing.value = true
    })
    expect(button).toBeDisabled()
    act(() => {
      first.resource.runtime.executing.value = false
    })
    expect(button).toBeEnabled()
  } finally {
    first.dispose()
    second.dispose()
  }
})
