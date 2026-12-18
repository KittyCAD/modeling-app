// Keep the conversation short. The attachment travels with the model question across follow-up turns.
const brief = (
  folder: string
) => `Use Zoo's kcl-simulation workflow to answer the user's question for the indicated project model.
Check the model and existing context first. Ask one or two short questions in chat for missing information
that materially affects the result (e.g. material, load magnitude, direction and application surface,
constraints, fluid conditions or acceptance limit). Wait for answers before solving. Confirm consequential
assumptions. Preserve the original geometry. Use inspected faces and the supported solver tools.
Retrieve the result with get_job_execution and inspect the returned artifacts. Distinguish solving,
postprocessing and attachment delivery. For structural results, attach the contour PNGs and both
vertex-colored surface meshes (von_mises.obj and displacement.obj) to the conversation. Also attach
fields.vtu from this solve for probing, sections and deformation. Check the returned artifact IDs and
which files were actually sent. For missing attachments, use use_job_execution_artifact with action
download on the existing solver job and each corresponding artifact ID. Never rerun to recover files.
Do not duplicate delivered files, substitute CAD meshes, import binary files as text or embed their
contents in the report. If an artifact is unavailable or delivery fails, name it in chat.
Never invent inputs, values, units, filenames, or safety conclusions. If blocked before submission, explain
what is missing in chat. If a job fails, identify the stage and diagnostic, with no fabricated results.

Save one UTF-8 Markdown file in the project using the project editing tools:
${folder}/<job_id>/report.md
This exact request folder is reserved for this prompt, including follow-up answers. Even if a prior
solve is reused, always create a new report here. Never edit, rename, delete or replace previous runs,
their reports or plots. Check the target first. If it already exists, stop and tell the user in chat.
Replace <job_id> with the complete UUID of the actual solver execution, not the inspection, mesh, case
or chat ID. Use the same ID as results/summary.json and the returned plots' execution_job_id.
Use a separate folder per solver run. Do not edit zoo-sim or unrelated files. Follow this schema:

# Part name: load case
Use a short title, including the load and units when applicable. Follow it immediately with the results.
## Results
Use a Markdown table with exactly these columns. Put the one or two most important measurements first.
| Quantity | Result | Location |
| --- | --- | --- |
Use a short label, value with units and a short location per row. Put secondary checks under Details.
If the solve failed, omit the table and state the failure and cause in the Takeaway. Never present invalid values.
## Takeaway
One sentence of at most 20 words answering the question. Compare against a supplied criterion only when justified.
## Limits
One short sentence with the most important limitation or missing criterion. Keep all necessary safety warnings.
## Plots
For each returned PNG use one standalone Markdown line with the EXACT attachment basename:
![Caption](filename.png)
Caption only the quantity and units. Put nonstandard plot scales and any plot-specific caveats in Details.
Do not repeat captions in prose, embed base64, include remote URLs, reference paths outside this folder,
or add placeholder plots. Mention a missing requested plot only if it affects the answer.
## Details
Keep this section compact. Record the question, criterion, assumptions, material, loads, supports, selected
regions, mesh, solver and status. Include necessary limitations, validation checks and the next check.
Keep model revisions, execution ID and date here only. Avoid delivery logs and repeated values.
Do not add a preamble, restate the table in prose or describe the reporting process.

Verify the report was saved and tell the user its path in chat.`

export function analysisRequest(model: string, question: string) {
  const id = crypto.randomUUID()
  const requestedAt = Date.now()
  const run = 'run-' + requestedAt + '-' + id
  const folder = 'analysis/' + run
  const name = 'Analysis brief (' + id + ').txt'
  return {
    run,
    requestedAt,
    prompt: [
      'Analyze ' +
        JSON.stringify(model) +
        ' and save a new report in ' +
        folder +
        '/<job_id>/report.md. Preserve all earlier runs. Attach plots, structural meshes and fields as specified in the attached analysis brief.',
      question.trim() || 'Ask me what I want to test.',
    ].join('\n'),
    attachments: [new File([brief(folder)], name, { type: 'text/plain' })],
  }
}
