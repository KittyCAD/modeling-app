// Keep the conversation short. The attachment travels with the model question across follow-up turns.
const brief = `Use Zoo's kcl-simulation workflow to answer the user's question for the indicated project model.
Check the model and existing context first. Ask one or two short questions in chat for missing information
that materially affects the result (e.g. material, load magnitude, direction and application surface,
constraints, fluid conditions or acceptance limit). Wait for answers before solving. Confirm consequential
assumptions. Preserve the original geometry. Use inspected faces and the supported solver tools.
Retrieve the result with get_job_execution and inspect the returned artifacts. Distinguish solving,
postprocessing and attachment delivery. Recover an existing job rather than resubmitting to recover plots.
Never invent inputs, values, units, filenames, or safety conclusions. If blocked before submission, explain
what is missing in chat. If a job fails, identify the stage and diagnostic, with no fabricated results.

Save one UTF-8 Markdown file in the project using the project editing tools:
analysis/<job_id>/report.md
Replace <job_id> with the complete UUID of the actual solver execution, not the inspection, mesh, case
or chat ID. Use the same ID as results/summary.json and the returned plots' execution_job_id.
Use a separate folder per solver run. Do not edit zoo-sim or unrelated files. Follow this schema:

# Short descriptive title
Model and revision if known, solver, job ID, status and date
## Question
The engineering question and acceptance criterion, if supplied.
## Inputs
Material, boundary conditions, loads and assumptions with units. Identify the selected regions.
## Results
Key measured quantities with units, locations, and comparison to the criterion where justified.
For each returned PNG use one standalone Markdown line in the following form, with a meaningful caption
(quantity, load case, units and any deformation scale) and the EXACT attachment basename:
![Caption](filename.png)
The Analysis pane pairs the returned images with the report. Do not embed base64, remote URLs, paths
outside this folder, or placeholder plots. Explicitly note any missing images.
## Interpretation and limits
Answer the question, identify uncertainty and describe the next check if needed.

Verify the report was saved and tell the user its path in chat.`

export function analysisRequest(model: string, question: string) {
  const name = 'Analysis brief (' + crypto.randomUUID() + ').txt'
  return {
    prompt: [
      'Analyze ' +
        JSON.stringify(model) +
        ' and save a Markdown report with the returned plots as specified in the attached analysis brief.',
      question.trim() || 'Ask me what I want to test.',
    ].join('\n'),
    attachments: [new File([brief], name, { type: 'text/plain' })],
  }
}
