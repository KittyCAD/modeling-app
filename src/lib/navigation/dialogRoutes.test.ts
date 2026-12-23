import {
  dialogs,
  buildDialogUrl,
  buildDialogReturnUrl,
} from '@src/lib/navigation/paths'
import { expect, it } from 'vitest'

it.each(['/local/model.kcl', '/project/cloud-id', '/local/%2Fprojects%2Fpart'])(
  'keeps project options while opening and closing dialogs under %s',
  (base) => {
    const settings = buildDialogUrl(
      base,
      dialogs.settings,
      '?pool=existing&settings=plugins',
      'user'
    )
    expect(settings).toBe(base + '?pool=existing&settings=user')
    expect(
      buildDialogReturnUrl(
        base,
        dialogs.settings,
        '?pool=existing&settings=user'
      )
    ).toBe(base + '?pool=existing')
    expect(
      buildDialogUrl(base, dialogs.telemetry, '?pool=existing&settings=user')
    ).toBe(base + '?pool=existing&telemetry=')
    expect(
      buildDialogReturnUrl(base, dialogs.telemetry, '?pool=existing')
    ).toBe(base + '?pool=existing')
  }
)
