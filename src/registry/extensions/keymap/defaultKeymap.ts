import { commandKey } from '@src/lib/commandUtils'
import {
  EXPORT_PROJECT_ARCHIVE_COMMAND,
  EXPORT_PROJECT_ARCHIVE_LABEL,
} from '@src/lib/constants'
import { createCameraKeymapItems } from '@src/lib/cameraViewCommands'
import { isDesktop } from '@src/lib/isDesktop'
import { getDeleteKeys, platform } from '@src/lib/utils'
import {
  CODE_EDITOR_FOCUSED_KEYMAP_SCOPE,
  CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE,
  HOME_KEYMAP_SCOPE,
  type KeymapDocument,
  keymapFacet,
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
  MODELING_DIALOG_FOCUSED_KEYMAP_SCOPE,
  PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import { APP_COMMAND_IDS } from '@src/registry/extensions/commands/appCommands'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { contribute } from 'plankton'

const BASE_KEYMAP_SOURCE = 'Base'
const FILE_KEYMAP_SCOPES = [
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
]

export const PROJECT_EXPLORER_COMMAND_IDS = {
  arrowLeft: 'project-explorer.arrow-left',
  arrowRight: 'project-explorer.arrow-right',
  arrowUp: 'project-explorer.arrow-up',
  arrowDown: 'project-explorer.arrow-down',
  enter: 'project-explorer.enter',
  rename: 'project-explorer.rename',
  delete: 'project-explorer.delete',
  copy: 'project-explorer.copy',
  paste: 'project-explorer.paste',
} as const

function createExitSketchBindings({
  id,
  scope,
  command,
  hidden,
  userBindingCommand,
}: {
  id: string
  scope: string
  command: string
  hidden?: boolean
  userBindingCommand?: string
}): KeymapDocument['bindings'] {
  return [
    {
      id,
      title: 'Exit Sketch',
      when: [scope],
      keystrokes: ['shift+escape'],
      command,
      hidden,
      userBindingCommand,
    },
  ]
}

export const defaultKeymap: KeymapDocument = {
  source: BASE_KEYMAP_SOURCE,
  bindings: [
    {
      id: 'command-palette.open',
      title: 'Open command palette',
      keystrokes: ['mod+k'],
      command: 'zds.commandPalette.open',
    },
    {
      id: 'command-palette.close',
      title: 'Close command palette',
      when: ['cmd-palette-open'],
      keystrokes: ['mod+k'],
      command: 'zds.commandPalette.close',
    },
    {
      id: 'command-palette.close-slash',
      title: 'Close command palette',
      when: ['cmd-palette-open'],
      keystrokes: ['mod+/'],
      command: 'zds.commandPalette.close',
      hidden: true,
      userBindingCommand: 'zds.commandPalette.close',
    },
    {
      id: 'modeling-dialog.submit',
      title: 'Submit modeling dialog',
      when: [MODELING_DIALOG_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['enter'],
      command: 'zds.modelingDialog.submit',
    },
    {
      id: 'settings.open',
      title: 'Open settings',
      keystrokes: [isDesktop() ? 'mod+,' : 'mod+shift+,'],
      command: 'zds.settings.open',
    },
    {
      id: 'settings.project',
      title: 'Project settings',
      when: ['settings-open'],
      keystrokes: ['p'],
      command: 'zds.settings.tab',
      arguments: {
        tab: 'project',
      },
    },
    {
      id: 'settings.user',
      title: 'User settings',
      when: ['settings-open'],
      keystrokes: ['u'],
      command: 'zds.settings.tab',
      arguments: {
        tab: 'user',
      },
    },
    {
      id: 'settings.focus-search',
      title: 'Focus settings search',
      when: ['settings-open'],
      keystrokes: ['ctrl+.'],
      command: APP_COMMAND_IDS.search.focusSettings,
    },
    {
      id: 'home.focus-project-search',
      title: 'Focus project search',
      when: [HOME_KEYMAP_SCOPE],
      keystrokes: ['ctrl+.'],
      command: APP_COMMAND_IDS.search.focusProjects,
    },
    {
      id: 'home.find-projects',
      title: 'Find projects',
      when: [HOME_KEYMAP_SCOPE],
      keystrokes: ['mod+f'],
      command: APP_COMMAND_IDS.search.focusProjects,
      hidden: true,
      userBindingCommand: APP_COMMAND_IDS.search.focusProjects,
    },
    {
      id: 'project.export-archive',
      title: EXPORT_PROJECT_ARCHIVE_LABEL,
      when: [...FILE_KEYMAP_SCOPES, CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+shift+s'],
      command: commandKey(EXPORT_PROJECT_ARCHIVE_COMMAND),
    },
    {
      id: 'editor.undo',
      title: 'Undo',
      when: FILE_KEYMAP_SCOPES,
      keystrokes: ['mod+z'],
      command: APP_COMMAND_IDS.editor.undo,
    },
    {
      id: 'editor.undo.code-editor-focused',
      title: 'Undo',
      when: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+z'],
      command: APP_COMMAND_IDS.editor.undo,
      hidden: true,
      userBindingCommand: APP_COMMAND_IDS.editor.undo,
    },
    {
      id: 'editor.redo',
      title: 'Redo',
      when: FILE_KEYMAP_SCOPES,
      keystrokes: ['mod+shift+z'],
      command: APP_COMMAND_IDS.editor.redo,
    },
    {
      id: 'editor.redo.code-editor-focused',
      title: 'Redo',
      when: [CODE_EDITOR_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+shift+z'],
      command: APP_COMMAND_IDS.editor.redo,
      hidden: true,
      userBindingCommand: APP_COMMAND_IDS.editor.redo,
    },
    ...(!isDesktop()
      ? [
          {
            id: 'editor.format',
            title: 'Format code',
            when: [CODE_EDITOR_NOT_FOCUSED_KEYMAP_SCOPE],
            keystrokes: ['alt+shift+f'],
            command: APP_COMMAND_IDS.editor.format,
          },
        ]
      : []),
    {
      id: 'editor.convert-to-variable',
      title: 'Convert to variable',
      when: FILE_KEYMAP_SCOPES,
      keystrokes: ['ctrl+shift+c'],
      command: APP_COMMAND_IDS.editor.convertToVariable,
    },
    ...getDeleteKeys().map((deleteKey) => ({
      id: `modeling.delete-selection.${deleteKey}`,
      title: 'Delete selection',
      when: FILE_KEYMAP_SCOPES,
      keystrokes: [deleteKey],
      command: APP_COMMAND_IDS.modeling.deleteSelection,
    })),
    {
      id: 'modeling.select-all-in-current-sketch',
      title: 'Select all in current sketch',
      when: [MODE_SKETCH_NO_FACE_KEYMAP_SCOPE, MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['mod+a'],
      command: APP_COMMAND_IDS.modeling.selectAllInCurrentSketch,
    },
    {
      id: 'modeling.toggle-snap-to-grid',
      title: 'Toggle snap to grid',
      when: FILE_KEYMAP_SCOPES,
      keystrokes: ['mod+g'],
      command: APP_COMMAND_IDS.modeling.toggleSnapToGrid,
    },
    {
      id: 'project-explorer.arrow-left',
      title: 'Close selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['arrowleft'],
      command: PROJECT_EXPLORER_COMMAND_IDS.arrowLeft,
    },
    {
      id: 'project-explorer.arrow-right',
      title: 'Open selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['arrowright'],
      command: PROJECT_EXPLORER_COMMAND_IDS.arrowRight,
    },
    {
      id: 'project-explorer.arrow-up',
      title: 'Select previous project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['arrowup'],
      command: PROJECT_EXPLORER_COMMAND_IDS.arrowUp,
    },
    {
      id: 'project-explorer.arrow-down',
      title: 'Select next project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['arrowdown'],
      command: PROJECT_EXPLORER_COMMAND_IDS.arrowDown,
    },
    {
      id: 'project-explorer.enter',
      title: 'Open selected project explorer file',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['enter'],
      command: PROJECT_EXPLORER_COMMAND_IDS.enter,
    },
    {
      id: 'project-explorer.rename',
      title: 'Rename selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['f2'],
      command: PROJECT_EXPLORER_COMMAND_IDS.rename,
    },
    {
      id: 'project-explorer.delete',
      title: 'Delete selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+backspace'],
      command: PROJECT_EXPLORER_COMMAND_IDS.delete,
    },
    ...(platform() === 'linux'
      ? [
          {
            id: 'project-explorer.delete.forward',
            title: 'Delete selected project explorer row',
            when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
            keystrokes: ['mod+delete'],
            command: PROJECT_EXPLORER_COMMAND_IDS.delete,
            hidden: true,
            userBindingCommand: PROJECT_EXPLORER_COMMAND_IDS.delete,
          },
        ]
      : []),
    {
      id: 'project-explorer.copy',
      title: 'Copy selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+c'],
      command: PROJECT_EXPLORER_COMMAND_IDS.copy,
    },
    {
      id: 'project-explorer.paste',
      title: 'Paste into selected project explorer row',
      when: [PROJECT_EXPLORER_FOCUSED_KEYMAP_SCOPE],
      keystrokes: ['mod+v'],
      command: PROJECT_EXPLORER_COMMAND_IDS.paste,
    },
    ...createCameraKeymapItems({ type: 'legacy' }),
    {
      id: 'toolbar.modeling.sketch',
      title: 'Start or edit sketch',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['s'],
      command: TOOLBAR_COMMAND_IDS.modeling.sketch,
    },
    {
      id: 'toolbar.modeling.extrude',
      title: 'Extrude',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['e'],
      command: 'modeling:Extrude',
    },
    {
      id: 'toolbar.modeling.sweep',
      title: 'Sweep',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['w'],
      command: 'modeling:Sweep',
    },
    {
      id: 'toolbar.modeling.loft',
      title: 'Loft',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['l'],
      command: 'modeling:Loft',
    },
    {
      id: 'toolbar.modeling.revolve',
      title: 'Revolve',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['r'],
      command: 'modeling:Revolve',
    },
    {
      id: 'toolbar.modeling.fillet',
      title: 'Fillet',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['f'],
      command: 'modeling:Fillet',
    },
    {
      id: 'toolbar.modeling.chamfer',
      title: 'Chamfer',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['c'],
      command: 'modeling:Chamfer',
    },
    {
      id: 'toolbar.modeling.offset-plane',
      title: 'Offset Plane',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['o'],
      command: 'modeling:Offset plane',
    },
    {
      id: 'toolbar.modeling.helix',
      title: 'Helix',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['h'],
      command: 'modeling:Helix',
    },
    {
      id: 'toolbar.modeling.insert',
      title: 'Import',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['i'],
      command: 'code:Insert',
    },
    {
      id: 'toolbar.modeling.mirror3d',
      title: 'Mirror',
      when: [MODE_MODELING_KEYMAP_SCOPE],
      keystrokes: ['m'],
      command: 'modeling:Mirror 3D',
    },
    ...createExitSketchBindings({
      id: 'toolbar.sketch.exit',
      scope: MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
      command: TOOLBAR_COMMAND_IDS.sketchSolve.exit,
    }),
    {
      id: 'toolbar.sketch.cancel',
      title: 'Cancel sketch action',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['escape'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.cancel,
    },
    {
      id: 'toolbar.sketch.tool-picker',
      title: 'Pick hovered sketch tool',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['p'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.toolPicker,
    },
    {
      id: 'toolbar.sketch.line',
      title: 'Line',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['l'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.line,
    },
    {
      id: 'toolbar.sketch.point',
      title: 'Point',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['.'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.point,
    },
    {
      id: 'toolbar.sketch.spline',
      title: 'Spline',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['s'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.spline,
    },
    {
      id: 'toolbar.sketch.circle-center',
      title: 'Center Circle',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['c'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.circleCenter,
    },
    {
      id: 'toolbar.sketch.center-arc',
      title: 'Center Arc',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['a'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.centerArc,
    },
    {
      id: 'toolbar.sketch.three-point-arc',
      title: '3-Point Arc',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['alt+a'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.threePointArc,
    },
    {
      id: 'toolbar.sketch.tangential-arc',
      title: 'Tangential Arc',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['shift+a'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.tangentialArc,
    },
    {
      id: 'toolbar.sketch.trim',
      title: 'Trim',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['m'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.trim,
    },
    {
      id: 'toolbar.sketch.corner-rectangle',
      title: 'Corner Rectangle',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['r'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.cornerRectangle,
    },
    {
      id: 'toolbar.sketch.center-rectangle',
      title: 'Center Rectangle',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['shift+r'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.centerRectangle,
    },
    {
      id: 'toolbar.sketch.angled-rectangle',
      title: 'Angled Rectangle',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['alt+r'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.angledRectangle,
    },
    {
      id: 'toolbar.sketch.coincident',
      title: 'Coincident',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['x'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.coincident,
    },
    {
      id: 'toolbar.sketch.midpoint',
      title: 'Midpoint',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['shift+x'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.midpoint,
    },
    {
      id: 'toolbar.sketch.tangent',
      title: 'Tangent',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['t'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.tangent,
    },
    {
      id: 'toolbar.sketch.parallel',
      title: 'Parallel',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['b'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.parallel,
    },
    {
      id: 'toolbar.sketch.perpendicular',
      title: 'Perpendicular',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['shift+b'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.perpendicular,
    },
    {
      id: 'toolbar.sketch.equal',
      title: 'Equal',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['e'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.equal,
    },
    {
      id: 'toolbar.sketch.symmetric',
      title: 'Symmetric',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['shift+e'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.symmetric,
    },
    {
      id: 'toolbar.sketch.vertical',
      title: 'Vertical',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['v'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.vertical,
    },
    {
      id: 'toolbar.sketch.horizontal',
      title: 'Horizontal',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['h'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.horizontal,
    },
    {
      id: 'toolbar.sketch.fixed',
      title: 'Fixed',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['f'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.fixed,
    },
    {
      id: 'toolbar.sketch.dimension',
      title: 'Dimension',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['d'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.dimension,
    },
    {
      id: 'toolbar.sketch.construction',
      title: 'Construction',
      when: [MODE_SKETCH_SOLVE_KEYMAP_SCOPE],
      keystrokes: ['q'],
      command: TOOLBAR_COMMAND_IDS.sketchSolve.construction,
    },
  ],
}
export const defaultKeymapItem = [
  contribute(keymapFacet, () => defaultKeymap, {
    key: defaultKeymap.source,
  }),
]
