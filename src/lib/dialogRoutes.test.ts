import {
  buildDialogUrl,
  buildDialogReturnUrl,
  PATHS,
} from '@src/lib/routePaths'
import { expect, it } from 'vitest'

it.each(['/local/model.kcl', '/project/cloud-id', '/local/%2Fprojects%2Fpart'])(
  'keeps project options while opening and closing dialogs under %s',
  (base) => {
    const settings = buildDialogUrl(
      base,
      PATHS.SETTINGS,
      '?pool=existing&tab=plugins',
      'user'
    )
    expect(settings).toBe(base + '/settings?pool=existing&tab=user')
    expect(
      buildDialogReturnUrl(
        base + '/settings',
        PATHS.SETTINGS,
        '?pool=existing&tab=user'
      )
    ).toBe(base + '?pool=existing')
    expect(
      buildDialogUrl(base, PATHS.TELEMETRY, '?pool=existing&tab=user')
    ).toBe(base + '/telemetry?pool=existing')
    expect(
      buildDialogReturnUrl(
        base + '/telemetry',
        PATHS.TELEMETRY,
        '?pool=existing'
      )
    ).toBe(base + '?pool=existing')
  }
)
