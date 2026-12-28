import {
  shouldDeleteRemoteOnProjectDelete,
  shouldPreserveRemoteOnProjectDelete,
} from '@src/lib/projectLibraries/commands/deletion'
import { describe, expect, test } from 'vitest'

describe('Home project deletion policy', () => {
  test('deletes the remote version only when the Home entry says delete removes the remote project', () => {
    expect(
      shouldDeleteRemoteOnProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: true,
      })
    ).toBe(true)
    expect(
      shouldDeleteRemoteOnProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: false,
      })
    ).toBe(false)
    expect(
      shouldDeleteRemoteOnProjectDelete({
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: undefined,
      })
    ).toBe(false)
    expect(
      shouldDeleteRemoteOnProjectDelete({
        deleteRemoteOnDelete: true,
      })
    ).toBe(false)
  })

  test('preserves the remote version when deleting a local cloud-backed copy that does not delete remote', () => {
    expect(
      shouldPreserveRemoteOnProjectDelete({
        localProjectPath: '/projects/bracket',
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: false,
      })
    ).toBe(true)
    expect(
      shouldPreserveRemoteOnProjectDelete({
        localProjectPath: '/cloud/bracket',
        remoteProjectId: 'remote-123',
        deleteRemoteOnDelete: true,
      })
    ).toBe(false)
  })
})
