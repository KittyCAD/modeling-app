import type { IElectronAPI } from '@root/interface'
import type { KclManager } from '@src/lang/KclManager'
import { linkTargetsToDfm } from '@src/lib/cam/featureLinks'
import {
  generateFullCam,
  generateReviewedCam,
  isCamExportRunning,
} from '@src/lib/cam/generate'
import {
  formatMachiningDuration,
  maxCamReportBytes,
  parseMachiningTime,
} from '@src/lib/cam/machiningTime'
import type { CamFaceLink, CamFeature } from '@src/lib/cam/types'
import { isArray } from '@src/lib/utils'

const groups = ['pocket', 'blind-hole', 'through-hole'] as const
const maxFeatures = 256

export const camTimingCommand = {
  id: 'cam.read_timing',
  title: 'Read CAM machining time',
  description:
    'Read the saved machining-time report for the active project. Use to answer how long an NC program takes or what the total machining time is. Use a filename or short program name, such as 04 top drill blind. Omit program_name for the total for the latest run. Report the saved estimate and exclusions instead of assuming a feed rate.',
  input_schema: {
    type: 'object',
    properties: {
      program_name: { type: 'string', maxLength: 200 },
    },
    additionalProperties: false,
  },
}

export const listCamCommand = {
  id: 'cam.list_programs',
  title: 'List saved CAM programs',
  description:
    'Read the generated CAM program filenames saved on disk for the active Design Studio project. Use when asked which CAM programs, toolpaths, or G-code files were generated. Use the returned inventory as the source of truth even if an earlier chat turn mentioned a CAM failure.',
  input_schema: {
    type: 'object',
    properties: {
      scope: { type: 'string', enum: ['latest', 'all'] },
    },
    additionalProperties: false,
  },
}

export const inspectCamCommand = {
  id: 'cam.inspect_program',
  title: 'Inspect a CAM program',
  description:
    'Find the DfM feature IDs linked to target faces of an existing CAM program for the active Design Studio model. Use when asked what a program, such as 02-top-rough, machines. Can select the program in the editor.',
  input_schema: {
    type: 'object',
    properties: {
      program_name: { type: 'string', maxLength: 200 },
      show_in_editor: { type: 'boolean' },
    },
    required: ['program_name'],
    additionalProperties: false,
  },
}

export const generateCamCommand = {
  id: 'cam.generate',
  title: 'Generate CAM',
  description:
    'Generate CAM for the active Design Studio model. Use for requests to generate CAM, toolpaths, or G-code. This operation exports the model without editing its KCL. Omit both selectors for a full export. Provide feature_group or specific DfM feature_ids for targeted CAM using an existing DfM Review. Returns program names for toolpath preview.',
  input_schema: {
    type: 'object',
    properties: {
      feature_group: { type: 'string', enum: groups },
      feature_ids: {
        type: 'array',
        minItems: 1,
        maxItems: maxFeatures,
        items: { type: 'string', maxLength: 200 },
      },
    },
    additionalProperties: false,
  },
}

export class CamCommandError extends Error {}

export type CamCommand =
  | {
      command_id: 'cam.read_timing'
      arguments: { programName?: string }
    }
  | {
      command_id: 'cam.list_programs'
      arguments: { scope: 'latest' | 'all' }
    }
  | {
      command_id: 'cam.inspect_program'
      arguments: { programName: string; showInEditor: boolean }
    }
  | {
      command_id: 'cam.generate'
      arguments: { group?: CamFeature['kind']; ids?: string[] }
    }

export function parseCamTimingPrompt(
  prompt: string
): Extract<CamCommand, { command_id: 'cam.read_timing' }> | undefined {
  const question = prompt
    .trim()
    .replace(/[`*]/g, '')
    .replace(/[?!]+$/, '')
    .replace(
      /\s+(?:from|using|according to|per) (?:the )?(?:saved )?CAM (?:timing )?report\.?$/i,
      ''
    )
    .replace(/^\s*(?:please,?\s+|can you tell me\s+|could you tell me\s+)/i, '')
  const target =
    /^how long (?:does|did|will|would) it take to (?:run|mill|machine|drill|cut) (.+?)\.?$/i.exec(
      question
    )?.[1] ??
    /^how long (?:does|do|did|will|would) (.+?) take(?: to (?:run|mill|machine|drill|cut))?\.?$/i.exec(
      question
    )?.[1] ??
    /^how long to (?:run|mill|machine|drill|cut) (.+?)\.?$/i.exec(
      question
    )?.[1] ??
    /^what(?: is| was|'s) (?:the )?(?:estimated )?(?:machining time|runtime|run time|cycle time|time estimate) (?:for|of) (.+?)\.?$/i.exec(
      question
    )?.[1]
  const asksTotal =
    /^what(?: is| was|'s) (?:the )?(?:total|overall) (?:cam |estimated )?(?:machining time|run time|runtime|cycle time|time)(?: (?:for|to run) (?:all )?(?:the )?(?:nc files|cam programs|g[ -]?code))?\.?$/i.test(
      question
    )
  if ((!target && !asksTotal) || (target && target.length > 200)) return
  const programName = target
    ?.replace(/^(?:all )?(?:of )?(?:(?:the|this|these) )?/i, '')
    .trim()
  const runSubject =
    /^(?:(?:cam |nc )?programs|(?:nc |g[ -]?code )?files|(?:whole |entire |latest )?(?:cam )?run|(?:cam )?toolpaths|g[ -]?code)$/i
  if (
    !asksTotal &&
    programName &&
    !runSubject.test(programName) &&
    !/^(?:.+\.nc|\d+\b.*)$|\b(?:top|bottom|front|back|side|drill|rough|finish|profile|facing)\b/i.test(
      programName
    )
  )
    return
  return {
    command_id: 'cam.read_timing',
    arguments: {
      programName:
        asksTotal || runSubject.test(programName ?? '')
          ? undefined
          : programName && timingProgramName(programName),
    },
  }
}

function timingProgramName(value: string) {
  return value
    .trim()
    .replace(/\s+(?:program|file|operation|toolpath)$/i, '')
    .replace(/\s+\.?nc$/i, '')
}

export function parseCamListingPrompt(
  prompt: string
): Extract<CamCommand, { command_id: 'cam.list_programs' }> | undefined {
  const text = prompt
    .trim()
    .toLowerCase()
    .replace(/[.?!]+$/, '')
    .replace(/,?\s+please$/, '')
    .replace(
      /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:tell|show) me (?=what |which )/,
      ''
    )
  const program =
    /\b(?:cam programs|cam files|cam outputs|toolpaths|g[ -]?code(?: files)?)\b/
  if (!program.test(text)) return
  const asksToList =
    /^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:list|show)(?: me)?\s+(?:(?:all|the|latest|saved|generated)\s+)*(?:cam (?:programs|files|outputs)|toolpaths|g[ -]?code(?: files)?)\b/.test(
      text
    )
  const asksWhatWasGenerated =
    /^(?:what|which)\b/.test(text) &&
    /\b(?:generat(?:e|ed)|saved|created|produced|on disk|available|are there|do (?:i|we) have)\b/.test(
      text
    ) &&
    !/\b(?:how|would|could|should|will|can)\b/.test(text)
  if (!asksToList && !asksWhatWasGenerated) return
  if (
    /\b(?:what|which)\b/.test(text) &&
    /\b(?:does|machines?|contains?|targets?|edits?)\b/.test(text)
  )
    return
  return {
    command_id: 'cam.list_programs',
    arguments: {
      scope: /\b(?:all|history|every)\b/.test(text) ? 'all' : 'latest',
    },
  }
}

export function parseCamGenerationPrompt(prompt: string) {
  const request = prompt
    .trim()
    .replace(/[.?!]+$/, '')
    .replace(/,?\s+please$/i, '')
    .match(
      /^(?:(?:please|can you|could you|would you)\s+)*(?:generate|create|make|run|export|produce)\s+(?:(?:the|some|full)\s+)?(?:cam(?:\s+(?:programs?|toolpaths?))?|g[ -]?code|toolpaths?)(?:\s+(.+))?$/i
    )
  if (!request) return
  const scope = (request[1] ?? '')
    .toLowerCase()
    .replace(
      /(?:^|\s)(?:with|using|in)\s+(?:(?:the|my)\s+)?(?:local\s+)?freecad(?:\s+(?:integration|runner))?$/,
      ''
    )
    .replace(/^(?:for|from|on)\s+/, '')
    .replace(
      /^(?:all\s+)?(?:of\s+)?(?:(?:the|this|my|our|current|active)\s+)+/,
      ''
    )
    .trim()
  const command = (
    args: Extract<CamCommand, { command_id: 'cam.generate' }>['arguments']
  ): Extract<CamCommand, { command_id: 'cam.generate' }> => ({
    command_id: 'cam.generate',
    arguments: args,
  })
  if (
    /^(?:whole\s+|entire\s+)?(?:model|part|design|enclosure|body|project|it|this|me)?$/.test(
      scope
    )
  )
    return command({})
  if (/^pockets?(?: and recesses)?$/.test(scope))
    return command({ group: 'pocket' })
  if (/^through[ -]holes?$/.test(scope))
    return command({ group: 'through-hole' })
  if (/^blind[ -]holes?$/.test(scope)) return command({ group: 'blind-hole' })
  const ids = scope.replace(/^feature ids?\s+/, '').split(/\s*(?:,|\band\b)\s*/)
  if (
    ids.length <= maxFeatures &&
    ids.every((id) => /^[a-z][\w-]*:\d+(?::\d+)*$/.test(id))
  ) {
    return command({ ids: [...new Set(ids)] })
  }
  return new CamCommandError(
    'Specify the whole model, pockets, blind holes, through holes, or DfM feature IDs for local CAM.'
  )
}

type GeneratedCamPrograms = {
  programs: { name: string; label?: string }[]
  has_report: boolean
  requested_features?: number
  completed_features?: number
}

type InspectedCamProgram = {
  program: string
  feature_ids: string[]
  targets: {
    step_face: number
    role: CamFaceLink['role']
    feature_ids: string[]
  }[]
}

type CamTiming =
  | { timing: 'unavailable'; message: string }
  | {
      timing: 'recorded'
      program?: string
      hours: number
      rapid_rate_mm_min?: number
      excludes_machine_overhead: boolean
    }

export function summarizeCamTiming(result: CamTiming) {
  if (result.timing === 'unavailable') return result.message
  const { program, hours, rapid_rate_mm_min: rapidRate } = result
  const duration = formatMachiningDuration(hours)
  const subject = program
    ? `\`${program.replace(/\`/g, '')}\``
    : 'The latest CAM run'
  const estimate = `${subject} is estimated at **${duration}** (${hours.toFixed(3)} h) in the saved CAM report.`
  const rate = rapidRate
    ? ` The report uses a rapid rate of ${rapidRate} mm/min.`
    : ''
  const exclusions = result.excludes_machine_overhead
    ? ' The estimate excludes acceleration, initial positioning, tool changes, and re-fixturing.'
    : ''
  return estimate + rate + exclusions
}

type SavedCamPrograms = {
  scope: 'latest' | 'all'
  run_count: number
  runs: {
    label?: string
    model?: string
    program_count: number
    programs: { name: string }[]
  }[]
}

function formatProgramNames(programs: { name: string }[], count: number) {
  const names = programs
    .slice(0, 20)
    .map(({ name }) => `- \`${name.replace(/\`/g, '')}\``)
  if (count > names.length) {
    names.push(`- ${count - names.length} more in **CAM programs**`)
  }
  return names.join('\n')
}

export function summarizeSavedCam(result: SavedCamPrograms) {
  if (!result.runs.length)
    return 'No saved CAM programs were found for this project.'
  const runs = result.runs.map((run) => {
    const details = [run.model, run.label].filter(Boolean).join(' · ')
    return [
      details ? `**${details}**` : undefined,
      formatProgramNames(run.programs, run.program_count),
    ]
      .filter(Boolean)
      .join('\n\n')
  })
  const count = result.run_count - result.runs.length
  return [
    result.scope === 'latest'
      ? 'The latest saved CAM run for this project contains:'
      : 'Saved CAM programs for this project:',
    ...runs,
    result.scope === 'all' && count > 0
      ? `${count} older ${count === 1 ? 'run is' : 'runs are'} available in **CAM programs**.`
      : undefined,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function summarizeGeneratedCam(result: GeneratedCamPrograms) {
  const { programs, has_report, requested_features, completed_features } =
    result
  if (!programs.length) return 'No CAM programs were generated.'
  const completion =
    completed_features !== undefined &&
    requested_features !== undefined &&
    completed_features < requested_features
      ? ` for ${completed_features} of ${requested_features} requested features`
      : ''
  return [
    `Generated ${programs.length} CAM ${programs.length === 1 ? 'program' : 'programs'}${completion}.`,
    formatProgramNames(programs, programs.length),
    has_report
      ? 'Use **CAM programs** to preview the toolpaths and view the CAM report.'
      : 'Use **CAM programs** to preview the toolpaths.',
  ].join('\n\n')
}

function validFeatureIds(value: unknown): value is string[] {
  return (
    isArray(value) &&
    value.length > 0 &&
    value.length <= maxFeatures &&
    value.every(
      (id) => typeof id === 'string' && id.length > 0 && id.length <= 200
    )
  )
}

export function parseCamCommand(
  id: string,
  args: Record<string, unknown>
): CamCommand | CamCommandError | undefined {
  if (id === 'cam.read_timing') {
    const name = args.program_name
    if (
      (name !== undefined &&
        (typeof name !== 'string' ||
          !name.trim() ||
          name.length > 200 ||
          name.includes('/') ||
          name.includes('\\'))) ||
      Object.keys(args).some((key) => key !== 'program_name')
    ) {
      return new CamCommandError(
        'Use a CAM program name from the dropdown or ask for the run total.'
      )
    }
    return {
      command_id: id,
      arguments: {
        programName: name === undefined ? undefined : timingProgramName(name),
      },
    }
  }
  if (id === 'cam.list_programs') {
    const scope = args.scope === undefined ? 'latest' : args.scope
    if (
      (scope !== 'latest' && scope !== 'all') ||
      Object.keys(args).some((key) => key !== 'scope')
    ) {
      return new CamCommandError(
        'Choose the latest run or all saved CAM programs.'
      )
    }
    return { command_id: id, arguments: { scope } }
  }
  if (id === 'cam.inspect_program') {
    const { program_name: name, show_in_editor: show } = args
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 200 ||
      name.includes('/') ||
      name.includes('\\') ||
      (show !== undefined && typeof show !== 'boolean') ||
      Object.keys(args).some(
        (key) => key !== 'program_name' && key !== 'show_in_editor'
      )
    ) {
      return new CamCommandError('Use a CAM program name from the dropdown.')
    }
    return {
      command_id: id,
      arguments: { programName: name.trim(), showInEditor: show === true },
    }
  }
  if (id === 'cam.generate') {
    const { feature_group: group, feature_ids: ids } = args
    const kind = groups.find((value) => value === group)
    if (
      (group !== undefined && !kind) ||
      (ids !== undefined && !validFeatureIds(ids)) ||
      (kind && ids !== undefined) ||
      Object.keys(args).some(
        (key) => key !== 'feature_group' && key !== 'feature_ids'
      )
    ) {
      return new CamCommandError(
        'Choose one DfM feature group or a list of feature IDs.'
      )
    }
    return {
      command_id: id,
      arguments: {
        group: kind,
        ids: ids === undefined ? undefined : [...new Set(ids)],
      },
    }
  }
}

export function createCamCommands(
  electron: IElectronAPI | undefined,
  getEditor: () => KclManager | undefined
) {
  if (!electron) return
  const {
    listLocalCamRuns,
    linkCamFaces,
    runLocalCam,
    runFeatureCam,
    readFileBounded,
    path,
  } = electron
  const definitions = [
    ...(listLocalCamRuns && typeof readFileBounded === 'function'
      ? [camTimingCommand]
      : []),
    ...(listLocalCamRuns ? [listCamCommand] : []),
    ...(listLocalCamRuns && linkCamFaces ? [inspectCamCommand] : []),
    ...(runLocalCam || runFeatureCam ? [generateCamCommand] : []),
  ]
  if (!definitions.length) return

  async function execute(
    command: CamCommand
  ): Promise<
    GeneratedCamPrograms | InspectedCamProgram | SavedCamPrograms | CamTiming
  > {
    const model = getEditor()
    if (!model)
      return Promise.reject(
        new CamCommandError('Open the model in Design Studio first.')
      )
    const sourcePath = model.path
    const projectPath = model.systemDeps.projectPath.peek()
    const sameProject = () =>
      getEditor()?.systemDeps.projectPath.peek() === projectPath
    if (command.command_id === 'cam.read_timing') {
      if (!listLocalCamRuns || !readFileBounded)
        return {
          timing: 'unavailable',
          message: 'Saved CAM timing reports are unavailable on this desktop.',
        }
      const saved = await listLocalCamRuns(projectPath)
      if (!sameProject())
        return {
          timing: 'unavailable',
          message:
            'The active project changed while reading the CAM report. Try again.',
        }
      const current = saved.filter(
        ({ sourcePath: source }) =>
          source && path.normalize(source) === path.normalize(sourcePath)
      )
      const candidates = [
        ...current,
        ...saved.filter((run) => !current.includes(run)),
      ]
      const name = command.arguments.programName
      let run = candidates[0]
      let program: string | undefined
      if (name) {
        const normalized = (value: string): string[] =>
          value
            .toLowerCase()
            .replace(/\.nc$/, '')
            .match(/[a-z0-9]+(?:\.\d+)?/g) ?? []
        const words = normalized(name)
        const matches = candidates
          .map((candidate) => {
            const names = candidate.programs.map(({ name: file }) => file)
            const exact = names.find(
              (file) => normalized(file).join(' ') === words.join(' ')
            )
            const partial =
              words.length && !/\.nc$/i.test(name)
                ? names.filter((file) =>
                    words.every((word) => normalized(file).includes(word))
                  )
                : []
            return { candidate, matches: exact ? [exact] : partial }
          })
          .find((entry) => entry.matches.length)
        if (!matches)
          return {
            timing: 'unavailable',
            message: 'No saved CAM program matches that name in this project.',
          }
        if (matches.matches.length > 1) {
          return {
            timing: 'unavailable',
            message: `More than one saved CAM program matches. Which one do you mean?\n\n${formatProgramNames(
              matches.matches.map((file) => ({ name: file })),
              matches.matches.length
            )}`,
          }
        }
        run = matches.candidate
        program = matches.matches[0]
      }
      if (!run)
        return {
          timing: 'unavailable',
          message: 'No saved CAM programs were found for this project.',
        }
      const report = path.join(run.directory, 'machining-time.txt')
      if (!run.reportPaths?.includes(report))
        return {
          timing: 'unavailable',
          message: 'This CAM run has no saved machining-time report.',
        }
      const bytes = await readFileBounded(report, maxCamReportBytes)
      if (!sameProject())
        return {
          timing: 'unavailable',
          message:
            'The active project changed while reading the CAM report. Try again.',
        }
      const timings = parseMachiningTime(new TextDecoder().decode(bytes))
      const hours = program
        ? timings.programs.get(program.toLowerCase())
        : timings.totalHours
      if (hours === undefined)
        return {
          timing: 'unavailable',
          message: program
            ? `The saved CAM report has no time for ${program}.`
            : 'The saved CAM report has no run total.',
        }
      return {
        timing: 'recorded',
        program,
        hours,
        rapid_rate_mm_min: timings.rapidRate,
        excludes_machine_overhead: timings.reportsExclusions,
      }
    }
    if (command.command_id === 'cam.list_programs') {
      if (!listLocalCamRuns)
        return Promise.reject(
          new CamCommandError(
            'Saved CAM programs are unavailable on this desktop.'
          )
        )
      if (!projectPath)
        return Promise.reject(
          new CamCommandError('Open a project in Design Studio first.')
        )
      const { scope } = command.arguments
      const saved = await listLocalCamRuns(projectPath)
      if (!sameProject())
        return Promise.reject(
          new CamCommandError(
            'The active project changed while reading CAM programs. Try again.'
          )
        )
      return {
        scope,
        run_count: saved.length,
        runs: saved.slice(0, scope === 'latest' ? 1 : 10).map((run) => ({
          label: run.label,
          model: run.sourcePath ? path.basename(run.sourcePath) : undefined,
          program_count: run.programs.length,
          programs: run.programs.slice(0, 20).map(({ name }) => ({ name })),
        })),
      } satisfies SavedCamPrograms
    }
    const generation = model.engineSceneGenerationSignal.peek()
    const isCurrent = () =>
      sameProject() &&
      getEditor() === model &&
      model.path === sourcePath &&
      model.engineSceneGenerationSignal.peek() === generation &&
      !model.isExecutingSignal.peek() &&
      !model.hasEditsSinceLastExecutionSignal.peek() &&
      !model.hasErrors()
    if (!isCurrent()) {
      return Promise.reject(
        new CamCommandError('Render the current model before using CAM.')
      )
    }

    const review = model.camDfmReview.peek()
    const reviewIsCurrent = () =>
      isCurrent() &&
      review?.isCurrent() === true &&
      model.camDfmReview.peek() === review

    if (command.command_id === 'cam.inspect_program') {
      if (!listLocalCamRuns || !linkCamFaces) {
        return Promise.reject(
          new CamCommandError('CAM inspection is unavailable on this desktop.')
        )
      }
      if (!review || !reviewIsCurrent()) {
        return Promise.reject(
          new CamCommandError('Run DfM Review for the active body first.')
        )
      }
      const { programName, showInEditor } = command.arguments
      const lookup = programName.replace(/\.nc$/i, '').toLowerCase()
      const saved = await listLocalCamRuns(projectPath)
      const latest = model.camRun.peek()
      const candidates =
        latest?.projectPath === projectPath
          ? [
              latest,
              ...saved.filter(
                ({ directory }) => directory !== latest.directory
              ),
            ]
          : saved
      const matches = candidates.flatMap((run) => {
        return run.programs
          .filter(
            ({ name }) => name.replace(/\.nc$/i, '').toLowerCase() === lookup
          )
          .map(({ name }) => ({ run, name }))
      })
      const match = matches.find(
        ({ run }) =>
          run.sourcePath &&
          path.normalize(run.sourcePath) === path.normalize(sourcePath)
      )
      if (!match && matches.length) {
        return Promise.reject(
          new CamCommandError(
            'Open the model that generated this CAM program to inspect its DfM links.'
          )
        )
      }
      if (!match)
        return Promise.reject(
          new CamCommandError(
            'That program was not found in the CAM dropdown for this model.'
          )
        )
      if (!reviewIsCurrent())
        return Promise.reject(
          new CamCommandError(
            'The active model or DfM review changed. Try again.'
          )
        )

      let targets: ReturnType<typeof linkTargetsToDfm> = []
      if (match.run.hasFaceTargets) {
        const links = await linkCamFaces(
          match.run.directory,
          review.archive
        ).catch((error: unknown) => {
          if (
            error instanceof Error &&
            error.message.includes('describe different solids')
          ) {
            return Promise.reject(
              new CamCommandError(
                'The CAM export and the reviewed body describe different solids. Choose the matching body or export CAM again.'
              )
            )
          }
          console.error('Could not match CAM target faces.', error)
          return Promise.reject(
            new CamCommandError(
              'Could not verify the CAM target faces for this review.'
            )
          )
        })
        targets = linkTargetsToDfm(links[match.name] ?? [], review)
      }
      if (!reviewIsCurrent())
        return Promise.reject(
          new CamCommandError(
            'The active model or DfM review changed. Try again.'
          )
        )
      if (showInEditor) {
        model.camProgramRequest.value = {
          file: path.join(match.run.directory, match.name),
          sceneGeneration: generation,
        }
      }
      return {
        program: match.name,
        feature_ids: [...new Set(targets.flatMap(({ ids }) => ids))],
        targets: targets.map(({ stepFace, role, ids }) => ({
          step_face: stepFace,
          role,
          feature_ids: ids,
        })),
      }
    }

    if (isCamExportRunning.peek())
      return Promise.reject(new CamCommandError('CAM is already running.'))
    if (!model.ast.body.length)
      return Promise.reject(
        new CamCommandError('CAM needs a rendered solid model.')
      )
    const { group, ids } = command.arguments
    let run
    let requestedFeatures: number | undefined
    if (group || ids) {
      if (!runFeatureCam)
        return Promise.reject(
          new CamCommandError('Feature CAM is unavailable on this desktop.')
        )
      if (!review || !reviewIsCurrent())
        return Promise.reject(
          new CamCommandError('Run DfM Review for the active body first.')
        )
      const features = review.features.flatMap(({ id, cam }) =>
        cam && (group ? cam.kind === group : ids?.includes(id)) ? [cam] : []
      )
      if (
        ids &&
        ids.some((id) => !features.some((feature) => feature.id === id))
      ) {
        return Promise.reject(
          new CamCommandError(
            'One or more feature IDs are missing from the current review or unsupported for CAM.'
          )
        )
      }
      if (!features.length || features.length > maxFeatures) {
        return Promise.reject(
          new CamCommandError(
            `Select between 1 and ${maxFeatures} supported DfM features.`
          )
        )
      }
      requestedFeatures = features.length
      run = await generateReviewedCam(
        runFeatureCam,
        model,
        {
          archive: review.archive,
          sourcePath,
          label: group ? `Zookeeper ${group} CAM` : 'Zookeeper feature CAM',
          features,
        },
        reviewIsCurrent
      )
    } else {
      if (!runLocalCam)
        return Promise.reject(
          new CamCommandError('Full CAM export is unavailable on this desktop.')
        )
      run = await generateFullCam(runLocalCam, model, isCurrent)
    }
    if (
      !isCurrent() ||
      (requestedFeatures !== undefined && !reviewIsCurrent())
    ) {
      return Promise.reject(
        new CamCommandError(
          'CAM finished for the earlier model or review. Return to it to see the saved programs.'
        )
      )
    }
    return {
      programs: run.programs.map(({ name, label }) => ({ name, label })),
      has_report: !!run.reportPaths?.length,
      ...(requestedFeatures === undefined
        ? {}
        : {
            requested_features: requestedFeatures,
            completed_features: run.completedFeatures ?? requestedFeatures,
          }),
    }
  }

  return { definitions, execute }
}
