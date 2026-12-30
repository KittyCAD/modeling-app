import {
  shouldDeleteRemoteOnHomeProjectDelete,
  shouldPreserveRemoteOnHomeProjectDelete,
} from '@src/lib/homeProjects/deletion'
import { describe, expect, test } from 'vitest'

describe('Home project deletion policy', () => {
  test('deletes the remote version only when the Home entry says delete removes the remote project', () => {
    expect(
      shouldDeleteRemoteOnHomeProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: true,
      })
    ).toBe(true)
    expect(
      shouldDeleteRemoteOnHomeProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: false,
      })
    ).toBe(false)
    expect(
      shouldDeleteRemoteOnHomeProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: undefined,
      })
    ).toBe(false)
    expect(
      shouldDeleteRemoteOnHomeProjectDelete({
        deleteRemoteOnDelete: true,
      })
    ).toBe(false)
  })

  test('preserves the remote version when deleting a local cloud-backed copy that does not delete remote', () => {
    expect(
      shouldPreserveRemoteOnHomeProjectDelete({
        localProjectPath: '/projects/bracket',
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: false,
      })
    ).toBe(true)
    expect(
      shouldPreserveRemoteOnHomeProjectDelete({
        localProjectPath: '/cloud/bracket',
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: true,
      })
    ).toBe(false)
  })
})
