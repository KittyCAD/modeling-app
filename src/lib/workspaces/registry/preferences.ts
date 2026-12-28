import { defineSetting, stored } from '@src/lib/settings/extensionSettings'
import type {
  LayoutsWithMetadata,
  PaneOpenBehavior,
} from '@src/lib/layout/types'
import { isArray } from '@src/lib/utils'
import {
  createLayoutWithMetadata,
  parseLayoutJsonWithMigrations,
  parseLayoutWithMigrations,
} from '@src/lib/layout/utils'
import type { LayoutWithMetadata } from '@src/lib/layout/types'
import { err } from '@src/lib/trap'
import type { ExtensionSettingTomlBinding } from '@src/lib/settings/extensionSettings'
function parseLayoutSettingValue(value: unknown): LayoutWithMetadata | Error {
  if (typeof value === 'string') {
    return parseLayoutJsonWithMigrations(value)
  }

  return parseLayoutWithMigrations(value)
}

const layoutsCodec: Pick<ExtensionSettingTomlBinding, 'fromToml' | 'toToml'> = {
  fromToml: (value) => {
    const layoutsValue =
      typeof value === 'string'
        ? (() => {
            try {
              return JSON.parse(value)
            } catch {
              return undefined
            }
          })()
        : value
    if (!layoutsValue || typeof layoutsValue !== 'object') {
      return undefined
    }

    const layouts = Object.entries(layoutsValue).reduce<LayoutsWithMetadata>(
      (parsedLayouts, [name, layoutValue]) => {
        const parsed = parseLayoutSettingValue(layoutValue)
        if (!err(parsed)) {
          parsedLayouts[name] = parsed
        }
        return parsedLayouts
      },
      {}
    )

    return Object.keys(layouts).length > 0 ? layouts : undefined
  },
  toToml: (value) => {
    if (!value || typeof value !== 'object') {
      return undefined
    }

    const layouts = Object.entries(value).reduce<Record<string, string>>(
      (serializedLayouts, [name, layoutValue]) => {
        if (
          !layoutValue ||
          typeof layoutValue !== 'object' ||
          !('layout' in layoutValue) ||
          !layoutValue.layout
        ) {
          return serializedLayouts
        }

        const layoutWithMetadata =
          'version' in layoutValue && typeof layoutValue.version === 'string'
            ? (layoutValue as LayoutWithMetadata)
            : createLayoutWithMetadata(
                layoutValue.layout as LayoutWithMetadata['layout']
              )
        serializedLayouts[name] = JSON.stringify(layoutWithMetadata)
        return serializedLayouts
      },
      {}
    )

    return Object.keys(layouts).length > 0 ? layouts : undefined
  },
}
export const workspacesPreferences = {
  layout: {
    paneOpenBehavior: defineSetting<PaneOpenBehavior>(
      {
        defaultValue: 'multiple',
        description:
          'Open multiple tabs together or a single tab at a time in each panel group.',
        hideOnLevel: 'project',
        validate: (v) => v === 'multiple' || v === 'single',
        commandConfig: {
          inputType: 'options',
          defaultValueFromContext: (context) =>
            context.layout.paneOpenBehavior.current,
          options: [
            { name: 'Multiple', value: 'multiple' },
            { name: 'Single', value: 'single' },
          ],
        },
      },
      stored('layout', 'tab_open_behavior', {
        fromToml: (value) =>
          value === 'multiple' || value === 'single' ? value : undefined,
        toToml: (value) =>
          value === 'multiple' || value === 'single' ? value : undefined,
      })
    ),
    configs: defineSetting<LayoutsWithMetadata>(
      {
        feedback: false,
        defaultValue: {},
        hideOnLevel: 'project',
        hideOnPlatform: 'both',
        validate: (v) =>
          typeof v === 'object' &&
          v !== null &&
          !isArray(v) &&
          Object.values(v).every(
            (layout) =>
              typeof layout === 'object' &&
              layout !== null &&
              'version' in layout &&
              typeof layout.version === 'string' &&
              'layout' in layout &&
              typeof layout.layout === 'object' &&
              layout.layout !== null
          ),
      },
      stored('layout', 'configs', layoutsCodec)
    ),
  },
}
