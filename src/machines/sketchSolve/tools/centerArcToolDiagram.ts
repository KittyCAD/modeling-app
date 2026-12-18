import { assertEvent, assign, fromPromise, setup } from 'xstate'

import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import {
  isSketchSolveErrorOutput,
  toastSketchSolveError,
} from '@src/machines/sketchSolve/sketchSolveErrors'
import type {
  SketchSolveMachineEvent,
  ToolInput,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  type ANIMATING_ARC,
  type SHOWING_RADIUS_PREVIEW,
  type TOOL_ID,
  type ToolContext,
  type ToolEvents,
  addPointListener,
  animateArcEndPointListener,
  createArcActor,
  finalizeArcActor,
  removePointListener,
  sendResultToParent,
  showRadiusPreviewListener,
  storeCreatedArcResult,
} from '@src/machines/sketchSolve/tools/centerArcToolImpl'

// This might seem a bit redundant, but this xstate visualizer stops working
// when TOOL_ID and constants are imported directly
export const toolId: typeof TOOL_ID = 'Center arc tool'

export const showingRadiusPreview: typeof SHOWING_RADIUS_PREVIEW =
  'Showing radius preview'
export const animatingArc: typeof ANIMATING_ARC = 'Animating arc'

export const machine = setup({
  types: {
    context: {} as ToolContext,
    events: {} as ToolEvents,
    input: {} as ToolInput,
  },
  guards: {
    'invoke output has error': ({ event }) =>
      'output' in event && isSketchSolveErrorOutput(event.output),
  },
  actions: {
    'show radius preview listener': showRadiusPreviewListener,
    'animate arc end point listener': animateArcEndPointListener,
    'add point listener': addPointListener,
    'remove point listener': removePointListener,
    'send result to parent': assign(sendResultToParent),
    'store created arc result': assign(storeCreatedArcResult),
    'toast sketch solve error': ({ event }) => {
      toastSketchSolveError(event)
    },
  },
  actors: {
    createArc: fromPromise(createArcActor),
    finalizeArc: fromPromise(finalizeArcActor),
  },
}).createMachine({
  /** @xstate-layout N4IgpgJg5mDOIC5QGEwDsAuYBOACAhtgMa4YD2ZANgMQCuaYAjrQJYAOA2gAwC6iobMrBYYWZNPxAAPRABYATABoQAT0QBOAIwBWAHSaFmgBzGuRrgGYAbLIC+t5akw4CxUhUq7sYfBBW4AMzI8InQsEMoWIgBral8IXEEWTG4+JBBBYVFxSRkEWWNdLmKuWSN5eUt1eQtlNXztLl11I3VtI21tK00LIxM7BxAncNcSciovHz9A4NxQ5wio2LgifDYwVMlMkTEJdLyCoyKSsoqqmrrEC3kAdl0O9V7NdRvnzS5Ne0cwl0Ixj10AGUABZkADuySguGwvhYtFgiW8ADcWGAwXEIAkkileFshDscvtEI09PIFLIuF1Kh0zLVVIgblYLLpGa91GYmUYmRYvkMfng-u4JiDwZDobD4YiwCi0dQVmsNrj0ttsntQHl3vIrLoyTVqpobNodFZLggbkZZPd9dVKtotWVecNfm5xp5kN58KI0FC-tQIOIwLpkkiyNFA06BS6Ae6fF6fcQEMGyKtValNsr8arcnJCiVSuVKhZqnT6tpZHdZApXtcyeaLDdHfzRkK3R646M5dhsMFdGxKJ6gtgALa6CPN12jttiv6JtAhlO7NNKgSZ3bZ-K5k4F84lxD9HVWV5GG4feTqLSfQZjwUTgCCaBYQ890+IdDYEE9YGbsDBa3WEHTFcsjXIkzW0Zlj3ZUoi3UKwuBuWRTVkGxdAsbRHnMTRGWqPpGwWccAXvR9n29Dt4kSMhkgwQCMlXQl1UQTVtV1It5ANWQjS6U0y00XQynQikbjPCwOPUPCRhvQiHyfdtfXldYaJVECGIQJidQUVj2M4k16QQKw+j4osuENQ4rHUAZvnwySJiImSXyIOgGGYdhFLotVpEYrgtXUvU2MNY1uK0ZoHmsY8LRuetxOdf4JgAMWSfBIgAL3sv0AyDOdQ3DJtrM8eK0ESlgUtImckwXcQlzSICCXcjUvOYjT9X8rjdM0by82MtpSg+V4osjGK8oS5LUpwbtsF7fsMEHEdryjOKhqK+zZ3nZ8Kt4VzgPojzVMpS1SjMixjMrCxem0JDHmCgSPnrZCHV5NAyAgOBJFmga8U22rEAAWh0+ofr6giJg9aZBzmJsiEiGJ3pq9csPUVCEJaeCvMZA1TQsQp3keCK2oMESLL5Ky5s8EUIVImEIDhBE2GRVEwWhrNQJPS0MasLouhuG0ylNBCjlaNjYIqA0KgbK8cuJydY3shnlO2oXdH03nMLtckzt0hCmlZYxjHKR55CMAHct0WySPjIgZa2vIT3kQzGUqc9kLa9RuLZ+42sac0KWuWQeTFomBt0fLCuKs2Lc+1StWYkwMaMETineX65BaVC4Jws4rH0y9LIkiX6CYVg2DYSEw9hyOdWj4w44+YzTVjisbk6LCCgNCL5HsewgA */
  context: ({ input }): ToolContext => ({
    centerPointId: undefined,
    centerPoint: undefined,
    centerSnapTarget: undefined,
    arcId: undefined,
    arcEndPointId: undefined,
    arcStartPoint: undefined,
    startSnapTarget: undefined,
    arcIsSwapped: undefined,
    sceneGraphDelta: {} as SceneGraphDelta,
    sceneInfra: input.sceneInfra,
    rustContext: input.rustContext,
    kclManager: input.kclManager,
    sketchId: input.sketchId || 0,
  }),
  id: toolId,
  initial: 'ready for center click',
  on: {
    unequip: {
      target: `#Center arc tool.unequipping`,
      description:
        "can be requested from the outside, but we want this tool to have the final say on when it's done.",
    },
  },
  description: 'Creates an arc by center and two endpoints',
  states: {
    'ready for center click': {
      entry: 'add point listener',
      on: {
        'add point': {
          target: showingRadiusPreview,
          guard: ({ event }) => {
            if (event.type !== 'add point') return false
            return 'clickNumber' in event
              ? event.clickNumber === 1 || !event.clickNumber
              : true
          },
          actions: assign(({ event }) => {
            assertEvent(event, 'add point')
            // Just store the center point coordinate, don't create a point segment
            return {
              centerPoint: event.data,
              centerSnapTarget: event.snapTarget,
            }
          }),
        },
        escape: {
          target: 'unequipping',
          description: 'ESC in ready state unequips the tool',
        },
      },
    },

    [showingRadiusPreview]: {
      entry: 'show radius preview listener',
      exit: 'remove point listener',
      on: {
        'add point': {
          target: 'Creating arc',
          guard: ({ event }) => {
            if (event.type !== 'add point') return false
            return 'clickNumber' in event ? event.clickNumber === 2 : false
          },
          actions: assign(({ event }) => {
            assertEvent(event, 'add point')
            return {
              startSnapTarget: event.snapTarget,
            }
          }),
        },
        escape: {
          target: 'unequipping',
          // No draft entities to clean up yet (only center point stored, no segments created)
        },
      },
    },

    'Creating arc': {
      invoke: {
        src: 'createArc',
        input: ({ event, context }) => {
          assertEvent(event, 'add point')
          if (!context.centerPoint) {
            return {
              error: 'Center point not set',
            }
          }
          return {
            centerPoint: context.centerPoint,
            startPoint: event.data,
            centerSnapTarget: context.centerSnapTarget,
            startSnapTarget: event.snapTarget,
            rustContext: context.rustContext,
            kclManager: context.kclManager,
            sketchId: context.sketchId,
          }
        },
        onDone: [
          {
            guard: 'invoke output has error',
            target: showingRadiusPreview,
            actions: 'toast sketch solve error',
          },
          {
            target: animatingArc,
            actions: ['send result to parent', 'store created arc result'],
          },
        ],
        onError: {
          target: showingRadiusPreview,
          actions: 'toast sketch solve error',
        },
      },
    },

    [animatingArc]: {
      entry: 'animate arc end point listener',
      exit: 'remove point listener',
      on: {
        'update arc swapped': {
          actions: assign(({ event }) => {
            if (event.type !== 'update arc swapped') return {}
            return {
              arcIsSwapped: event.data,
            }
          }),
        },
        'add point': {
          target: 'Finalizing arc',
          guard: ({ event }) => {
            if (event.type !== 'add point') return false
            return 'clickNumber' in event ? event.clickNumber === 3 : false
          },
        },
        escape: {
          target: 'unequipping',
          actions: ({ self }) => {
            const sendData: SketchSolveMachineEvent = {
              type: 'delete draft entities',
            }
            self._parent?.send(sendData)
          },
        },
        unequip: {
          target: 'unequipping',
          actions: ({ self }) => {
            const sendData: SketchSolveMachineEvent = {
              type: 'delete draft entities',
            }
            self._parent?.send(sendData)
          },
        },
      },
    },

    'Finalizing arc': {
      invoke: {
        src: 'finalizeArc',
        input: ({ event, context }) => {
          assertEvent(event, 'add point')
          if (
            !context.arcId ||
            !context.centerPoint ||
            !context.sceneGraphDelta
          ) {
            return {
              error: 'Arc ID, center point, or scene graph not set',
            }
          }
          return {
            arcId: context.arcId,
            centerPoint: context.centerPoint,
            endPoint: event.data,
            sceneGraphDelta: context.sceneGraphDelta,
            centerSnapTarget: context.centerSnapTarget,
            startSnapTarget: context.startSnapTarget,
            endSnapTarget: event.snapTarget,
            rustContext: context.rustContext,
            kclManager: context.kclManager,
            sketchId: context.sketchId,
            arcIsSwapped: context.arcIsSwapped,
          }
        },
        onDone: [
          {
            guard: 'invoke output has error',
            target: animatingArc,
            actions: 'toast sketch solve error',
          },
          {
            target: 'ready for center click',
            actions: [
              'send result to parent',
              ({ self }) => {
                const sendData: SketchSolveMachineEvent = {
                  type: 'clear draft entities',
                }
                self._parent?.send(sendData)
              },
              assign({
                // Clear context values for the next arc
                centerPoint: undefined,
                centerPointId: undefined,
                centerSnapTarget: undefined,
                arcId: undefined,
                arcEndPointId: undefined,
                arcStartPoint: undefined,
                startSnapTarget: undefined,
                arcIsSwapped: undefined,
              }),
            ],
          },
        ],
        onError: {
          target: animatingArc,
          actions: 'toast sketch solve error',
        },
      },
    },

    unequipping: {
      type: 'final',
      entry: [
        'remove point listener',
        ({ self }) => {
          const sendData: SketchSolveMachineEvent = {
            type: 'clear draft entities',
          }
          self._parent?.send(sendData)
        },
      ],
      description: 'Any teardown logic should go here.',
    },
  },
})
