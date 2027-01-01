import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { AutoUpdateDownloadStatus } from '@src/components/StatusBar/AutoUpdateDownloadStatus'

describe('AutoUpdateDownloadStatus', () => {
  test('renders progress text and bar width from download progress', () => {
    render(
      <AutoUpdateDownloadStatus
        progress={{
          bytesPerSecond: 1_000_000,
          delta: 10_000,
          percent: 42.4,
          total: 100_000_000,
          transferred: 42_400_000,
        }}
      />
    )

    expect(screen.getByTestId('auto-update-download-status')).toHaveTextContent(
      'Update 42%'
    )
    expect(screen.getByTestId('auto-update-download-progress-bar')).toHaveStyle(
      'width: 42%'
    )
  })

  test('shows 100% only after the last download chunk arrives', () => {
    const MiB = 1024 * 1024
    const progress = {
      bytesPerSecond: MiB,
      delta: MiB,
      percent: 99.5,
      total: 200 * MiB,
      transferred: 199 * MiB,
    }
    const { rerender } = render(
      <AutoUpdateDownloadStatus progress={progress} />
    )

    expect(screen.getByText('Update 99%')).toBeVisible()
    expect(screen.getByTestId('auto-update-download-progress-bar')).toHaveStyle(
      'width: 99%'
    )

    rerender(
      <AutoUpdateDownloadStatus
        progress={{ ...progress, percent: 100, transferred: progress.total }}
      />
    )

    expect(screen.getByText('Update 100%')).toBeVisible()
    expect(screen.getByTestId('auto-update-download-progress-bar')).toHaveStyle(
      'width: 100%'
    )
  })

  test('clamps percent above 100', () => {
    render(
      <AutoUpdateDownloadStatus
        progress={{
          bytesPerSecond: 1_000_000,
          delta: 10_000,
          percent: 101.2,
          total: 100_000_000,
          transferred: 100_000_000,
        }}
      />
    )

    expect(screen.getByTestId('auto-update-download-progress-bar')).toHaveStyle(
      'width: 100%'
    )
  })
})
