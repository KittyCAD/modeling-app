import { describe, expect, it, vi } from 'vitest'

import { getAppFolderNameFromBuild } from '@src/lib/appFolderName'

type AppFolderNameFromBuildCase = {
  name: string
  input: Parameters<typeof getAppFolderNameFromBuild>[0]
  expected: string
}

const cases: AppFolderNameFromBuildCase[] = [
  {
    name: 'uses the production app id for versioned macOS builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: '1.2.3',
      platform: 'darwin',
    },
    expected: 'dev.zoo.modeling-app',
  },
  {
    name: 'uses the staging app id for staging builds',
    input: {
      packageName: 'zoo-modeling-app-staging',
      packageVersion: '1.2.3',
      platform: 'darwin',
    },
    expected: 'dev.zoo.modeling-app-staging',
  },
  {
    name: 'uses the local app id for unversioned debug builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: '0.0.0',
      platform: 'darwin',
    },
    expected: 'dev.zoo.modeling-app-local',
  },
  {
    name: 'uses the local app id for dev builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: 'dev',
      platform: 'win32',
    },
    expected: 'dev.zoo.modeling-app-local',
  },
  {
    name: 'preserves the production package name on Linux',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: '1.2.3',
      platform: 'linux',
    },
    expected: 'zoo-modeling-app',
  },
  {
    name: 'uses a separate folder for unversioned Linux debug builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: '0.0.0',
      platform: 'linux',
    },
    expected: 'zoo-modeling-app-local',
  },
  {
    name: 'uses a separate folder for Linux dev builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: 'dev',
      platform: 'linux',
    },
    expected: 'zoo-modeling-app-local',
  },
  {
    name: 'preserves the staging package name on Linux',
    input: {
      packageName: 'zoo-modeling-app-staging',
      packageVersion: '1.2.3',
      platform: 'linux',
    },
    expected: 'zoo-modeling-app-staging',
  },
  {
    name: 'preserves the staging folder for unversioned Linux builds',
    input: {
      packageName: 'zoo-modeling-app-staging',
      packageVersion: '0.0.0',
      platform: 'linux',
    },
    expected: 'zoo-modeling-app-staging',
  },
  {
    name: 'uses custom app id bases for non-Linux builds',
    input: {
      packageName: 'zoo-modeling-app',
      packageVersion: 'dev',
      platform: 'darwin',
      appIdBase: 'corp.zoo.design-studio',
    },
    expected: 'corp.zoo.design-studio-local',
  },
]

describe('getAppFolderNameFromBuild', () => {
  it.each(cases)('$name', ({ input, expected }) => {
    expect(getAppFolderNameFromBuild(input)).toBe(expected)
  })

  it('isolates the custom desktop profile and settings folder', async () => {
    vi.stubEnv(
      'VITE_ZDS_DFM_RUNNER',
      '/local/fruit-loops/native/run-cnc-reports'
    )
    vi.resetModules()
    try {
      const custom = await import('@src/lib/appFolderName')
      expect(
        custom.getAppFolderNameFromBuild({
          packageName: 'zoo-modeling-app',
          packageVersion: '0.0.0',
          platform: 'darwin',
        })
      ).toBe('dev.zoo.modeling-app-dfm')
      expect(
        custom.getAppFolderName({
          packageName: 'zoo-modeling-app',
          platform: 'darwin',
          isStaging: false,
          isStagingOrDebug: true,
        })
      ).toBe('dev.zoo.modeling-app-dfm')
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })
})
