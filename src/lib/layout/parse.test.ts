import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import { testLayoutConfig } from '@src/lib/layout/configs/test'
import { parseAction, parseLayoutInner } from '@src/lib/layout/parse'
import type {
  Action,
  Layout,
  PaneLayout,
  SimpleLayout,
  SplitLayout,
} from '@src/lib/layout/types'
import { ActionType, AreaType, LayoutType } from '@src/lib/layout/types'
import { describe, expect, it } from 'vitest'

const validSimpleLayout = {
  type: LayoutType.Simple,
  id: crypto.randomUUID(),
  label: 'Test simple',
  areaType: AreaType.FeatureTree,
} satisfies SimpleLayout

const validSplitLayout = {
  type: LayoutType.Splits,
  id: 'test',
  label: 'Test split',
  orientation: 'inline',
  sizes: [50, 50],
  children: [
    structuredClone(validSimpleLayout),
    structuredClone(validSimpleLayout),
  ],
} satisfies SplitLayout

const validAction = {
  id: crypto.randomUUID(),
  label: 'Test action',
  icon: 'filePlus',
  actionType: ActionType.AddFile,
} satisfies Action

const validPaneLayout = {
  type: LayoutType.Panes,
  id: 'test',
  label: 'Test split',
  side: 'inline-start',
  splitOrientation: 'inline',
  sizes: [40, 60],
  activeIndices: [1, 3],
  children: [
    { ...validSimpleLayout, icon: 'model' },
    { ...validSimpleLayout, icon: 'sparkles' },
    { ...validSimpleLayout, icon: 'code' },
    { ...validSimpleLayout, icon: 'logs' },
  ],
  controlBar: { type: 'standard', actions: [structuredClone(validAction)] },
} satisfies PaneLayout

describe('Layout utils', () => {
  describe('Layout parsing', () => {
    it('keeps a contributed control bar ID for the registry to resolve', () => {
      const controlBar = { type: 'contributed', id: 'plugin.drawer' }
      expect(
        parseLayoutInner({ ...validPaneLayout, controlBar })
      ).toHaveProperty('controlBar', controlBar)
    })

    it('moves legacy actions into the standard pane control bar in order', () => {
      const { controlBar: _controlBar, ...legacy } = validPaneLayout
      const actions = [validAction, { ...validAction, id: 'another-action' }]
      const parsed = parseLayoutInner({ ...legacy, actions })
      expect(parsed).toHaveProperty('controlBar', { type: 'standard', actions })
      expect(parsed).not.toHaveProperty('actions')
    })

    it.each([undefined, 42, { type: 'contributed', id: ' ' }])(
      'uses the standard pane control bar for a missing or malformed choice %j',
      (controlBar) => {
        expect(
          parseLayoutInner({ ...validPaneLayout, controlBar })
        ).toHaveProperty('controlBar', { type: 'standard', actions: [] })
      }
    )

    describe('simple layouts', () => {
      it('should parse valid simple layout with no change', () => {
        // Nothing should be altered if the layout is valid
        expect(parseLayoutInner(validSimpleLayout)).toStrictEqual(
          validSimpleLayout
        )
      })

      it('should parse extension areaType strings', () => {
        const extensionAreaType = {
          ...validSimpleLayout,
          areaType: 'myExtension.myArea',
        } as unknown as Layout

        expect(parseLayoutInner(extensionAreaType)).toStrictEqual(
          extensionAreaType
        )
      })

      it('should error on missing or non-string areaType', () => {
        const { areaType: _, ...missingAreaType } = validSimpleLayout

        const badAreaType = {
          ...validSimpleLayout,
          areaType: 1,
        } as unknown as Layout

        expect(parseLayoutInner(badAreaType)).toBeInstanceOf(Error)
        expect(parseLayoutInner(missingAreaType)).toBeInstanceOf(Error)
      })

      it('should heal a missing label', () => {
        const { label: _, ...missingLabel } = structuredClone(validSimpleLayout)

        expect(parseLayoutInner(missingLabel)).toHaveProperty('label')
      })
    })

    describe('split layouts', () => {
      it('should parse valid split layout', () => {
        // Nothing should be altered if the layout is valid
        expect(parseLayoutInner(validSplitLayout)).toStrictEqual(
          validSplitLayout
        )
      })

      it('should heal missing or invalid sizes', () => {
        const hasTooManySizes = structuredClone(validSplitLayout)
        hasTooManySizes.sizes = [50, 25, 25]
        const hasHigherThanOneHundredSizes = structuredClone(validSplitLayout)
        hasHigherThanOneHundredSizes.sizes = [50, 75]

        const { sizes: _, ...missingSizes } = structuredClone(validSplitLayout)

        expect(parseLayoutInner(hasTooManySizes)).toHaveProperty(
          'sizes',
          [50, 50]
        )
        expect(parseLayoutInner(hasHigherThanOneHundredSizes)).toHaveProperty(
          'sizes',
          [50, 50]
        )
        expect(parseLayoutInner(missingSizes)).toHaveProperty('sizes', [50, 50])
      })

      it('should heal missing or invalid orientation', () => {
        const hasBadOrientation = structuredClone(validSplitLayout)
        hasBadOrientation.orientation = 'bad-bad' as 'inline'

        const { orientation: _, ...missingOrientation } =
          structuredClone(validSplitLayout)

        expect(parseLayoutInner(hasBadOrientation)).not.toBeInstanceOf(Error)
        expect(parseLayoutInner(hasBadOrientation)).toHaveProperty(
          'orientation'
        )
        expect(parseLayoutInner(missingOrientation)).toHaveProperty(
          'orientation'
        )
      })
    })

    describe('actions', () => {
      it('should parse valid action', () => {
        // Nothing should be altered if the layout is valid
        expect(parseAction(validAction)).toStrictEqual(validAction)
      })

      it('should parse extension actionType strings', () => {
        const extensionAction = {
          ...validAction,
          actionType: 'myExtension.myAction',
        } as unknown as Action

        expect(parseAction(extensionAction)).toStrictEqual(extensionAction)
      })

      it('should heal a missing label', () => {
        const { label: _, ...missingLabel } = structuredClone(validAction)

        expect(parseAction(missingLabel)).toHaveProperty('label')
      })

      it('should heal a missing id', () => {
        const { id: _, ...missingID } = structuredClone(validAction)

        expect(parseAction(missingID)).not.toBeInstanceOf(Error)
        expect(parseAction(missingID)).toHaveProperty('id')
      })

      it('should fail on missing or bad icon', () => {
        const { icon: _, ...missingIcon } = structuredClone(validAction)
        const badIcon = {
          ...validAction,
          icon: 'bad-bad',
        } as unknown as Action
        expect(parseAction(missingIcon)).toBeInstanceOf(Error)
        expect(parseAction(badIcon)).toBeInstanceOf(Error)
      })
    })

    describe('pane layouts', () => {
      it('should parse valid pane layout', () => {
        // Nothing should be altered if the layout is valid
        expect(parseLayoutInner(validPaneLayout)).toStrictEqual(validPaneLayout)
      })

      it('should heal missing or invalid sizes', () => {
        const hasTooFewSizes = structuredClone(validPaneLayout)
        hasTooFewSizes.sizes = [100]
        const hasHigherThanOneHundredSizes = structuredClone(validPaneLayout)
        hasHigherThanOneHundredSizes.sizes = [50, 75]

        const { sizes: _, ...missingSizes } = structuredClone(validPaneLayout)

        expect(parseLayoutInner(hasTooFewSizes)).toHaveProperty(
          'sizes',
          [50, 50]
        )
        expect(parseLayoutInner(hasHigherThanOneHundredSizes)).toHaveProperty(
          'sizes',
          [50, 50]
        )
        expect(parseLayoutInner(missingSizes)).toHaveProperty('sizes', [50, 50])
      })

      it('should heal missing or invalid splitOrientation', () => {
        const hasBadOrientation = structuredClone(validPaneLayout)
        hasBadOrientation.splitOrientation = 'bad-bad' as 'inline'

        const { splitOrientation: _, ...missingOrientation } =
          structuredClone(validPaneLayout)

        expect(parseLayoutInner(hasBadOrientation)).not.toBeInstanceOf(Error)
        expect(parseLayoutInner(hasBadOrientation)).toHaveProperty(
          'splitOrientation'
        )
        expect(parseLayoutInner(missingOrientation)).toHaveProperty(
          'splitOrientation'
        )
      })

      it('should drop invalid children', () => {
        const hasInvalidChild = structuredClone(validPaneLayout)
        // @ts-expect-error: We're breaking a valid Layout
        hasInvalidChild.children[1].type = 'bad-type'
        // @ts-expect-error: We're breaking a valid Layout
        hasInvalidChild.children[0].icon = 'bad-icon'

        const parsedLayout = parseLayoutInner(hasInvalidChild)

        expect(parsedLayout).not.toBeInstanceOf(Error)
        // We fall back hard onto dividing space evenly among the safe remaining activeIndices
        expect(parsedLayout).toHaveProperty('sizes', [100])
        expect(parsedLayout).toHaveProperty('children')
        if (parsedLayout instanceof Error || parsedLayout.type !== 'panes') {
          throw new Error('this is for TS type narrowing within the test')
        }
        // We dropped the children
        expect(parsedLayout.children).toHaveLength(2)
        // The invalid children result in unsafe activeIndices, which are also dropped
        expect(parsedLayout.activeIndices).toStrictEqual([0])
      })

      it('should drop invalid actions', () => {
        const hasInvalidAction = structuredClone(validPaneLayout)
        hasInvalidAction.controlBar.actions = [
          structuredClone(validAction),
          structuredClone(validAction),
        ]
        // @ts-expect-error: We're breaking a valid Layout
        hasInvalidAction.controlBar.actions[1].icon = 'bad-icon'

        const parsedLayout = parseLayoutInner(hasInvalidAction)

        expect(parsedLayout).not.toBeInstanceOf(Error)
        if (parsedLayout instanceof Error || parsedLayout.type !== 'panes') {
          throw new Error('this is for TS type narrowing within the test')
        }
        expect(parsedLayout.controlBar).toEqual({
          type: 'standard',
          actions: [validAction],
        })
      })

      it('should clear sizes if there are no activeIndices', () => {
        const hasNoActiveIndices = structuredClone(validPaneLayout)
        hasNoActiveIndices.activeIndices = []

        expect(parseLayoutInner(hasNoActiveIndices)).toHaveProperty('sizes', [])
      })
    })

    it('parses onExpandSize for those pane layouts that have it', () => {
      const paneChildWithOnExpandSize: PaneLayout =
        structuredClone(validPaneLayout)
      paneChildWithOnExpandSize.onExpandSize = 30

      expect(parseLayoutInner(paneChildWithOnExpandSize)).toHaveProperty(
        'onExpandSize',
        30
      )
    })

    it('validates the defaultLayoutConfig', () => {
      const parsedDefaultLayout = parseLayoutInner(defaultLayoutConfig)

      // Verify a few nested properties to know that we didn't error out while validating it
      expect(parsedDefaultLayout).toHaveProperty('type', 'split')
      expect(parsedDefaultLayout).toHaveProperty(
        'children.0.children.0.children.0.type',
        'simple'
      )
      expect(parsedDefaultLayout).toHaveProperty('children.2.type', 'panes')
    })

    it('validates the testLayoutConfig', () => {
      const parsedDefaultLayout = parseLayoutInner(testLayoutConfig)

      // Verify a few nested properties to know that we didn't error out while validating it
      expect(parsedDefaultLayout).toHaveProperty('type', 'split')
      expect(parsedDefaultLayout).toHaveProperty(
        'children.0.children.0.type',
        'simple'
      )
      expect(parsedDefaultLayout).toHaveProperty('children.1.type', 'split')
    })
  })
})
