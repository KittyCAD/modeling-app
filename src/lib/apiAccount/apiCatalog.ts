// Topics and examples follow the Zoo API reference in KittyCAD/website#5130.
import catalog from '@src/lib/apiAccount/endpoints.json'
import { isArray, isRecord } from '@src/lib/utils'

export const apiWorkflows = [
  {
    title: '3D Modeling',
    api: 'Engine API',
    guide: 'api-modeling',
    paths: ['/ws/modeling'],
    description: 'Build a model from dimensions and code.',
    tasks: [
      {
        name: 'Solid modeling',
        hint: 'Extrude or revolve a sketch',
        label: 'Build a solid from a sketch',
        title: 'Build a mounting plate',
        description:
          'Start with a rectangular sketch and two circles in plate.kcl. Extrude the region around the holes by 5 mm.',
        result: 'One solid, 80 × 40 × 5 mm',
        calls: ['WebSocket /ws/modeling/commands'],
      },
      {
        name: 'Circular patterns',
        hint: 'Repeat parts around an axis',
        label: 'Repeat parts around an axis',
        title: 'Repeat a part in a circle',
        description:
          'Set the number of instances to six. The original plate counts as the first instance.',
        result: '6 plates, spaced 60° apart',
        calls: ['WebSocket /ws/modeling/commands'],
      },
      {
        name: 'Model previews',
        hint: 'Render a view as a PNG',
        label: 'Render a PNG preview',
        title: 'Render a model preview',
        description:
          'Run the plate in the modeling engine and save a snapshot. Check that both holes are visible.',
        result: 'preview.png',
        calls: ['WebSocket /ws/modeling/commands'],
      },
    ],
  },
  {
    title: 'AI-Powered CAD',
    api: 'Agent API',
    guide: 'api-agent',
    paths: ['/ml', '/user/text-to-cad', '/ws/ml'],
    description: 'Describe a part or ask Zookeeper to change one.',
    tasks: [
      {
        name: 'Text to CAD',
        hint: 'Turn words into editable CAD',
        label: 'Turn a description into CAD',
        title: 'Describe the part you want',
        description:
          'Make an 80 × 40 × 5 mm plate with two 6 mm through-holes, 60 mm apart. Keep the thickness editable.',
        result: 'An editable KCL design',
        calls: ['WebSocket /ws/ml/copilot'],
      },
      {
        name: 'Design edits',
        hint: 'Resize a part in plain English',
        label: 'Edit an existing design',
        title: 'Change one dimension',
        description:
          'Ask Zookeeper to increase the plate thickness from 5 mm to 8 mm while keeping the hole diameters and spacing fixed.',
        result: 'An 8 mm plate with the same holes',
        calls: ['WebSocket /ws/ml/copilot'],
      },
      {
        name: 'CAD assistance',
        hint: 'Ask about a design',
        label: 'Ask about a model',
        title: 'Ask how the model works',
        description:
          'Send the sample with your question. Which parameter controls the distance between the holes? Explain without changing the design.',
        result: 'The pitch sets the hole spacing to 60 mm.',
        calls: ['WebSocket /ws/ml/copilot'],
      },
    ],
  },
  {
    title: 'CAD File Conversion',
    api: 'File Format API',
    guide: 'api-conversion',
    paths: ['/file/conversion'],
    description: 'Turn an existing CAD file into a different format.',
    tasks: [
      {
        name: '3D printing',
        hint: 'STEP → STL',
        label: 'Print a part with STL',
        title: 'Prepare a part for printing',
        description:
          'Convert plate.step to STL. Save the decoded file and open it in your slicer using millimeters.',
        result: 'plate.stl · 80 mm long',
        calls: ['POST /file/conversion/step/stl'],
      },
      {
        name: 'Web viewers',
        hint: 'STEP → GLB',
        label: 'Show a GLB on the web',
        title: 'Show a part on the web',
        description:
          'Choose glTF with binary storage. Poll the async operation using the returned ID. When it completes, decode the GLB from outputs and open it in a web viewer.',
        result: 'plate.glb · one file',
        calls: ['POST /file/conversion', 'GET /async/operations/{id}'],
      },
      {
        name: 'Graphics tools',
        hint: 'STEP → OBJ',
        label: 'Export an OBJ mesh',
        title: 'Export a mesh',
        description:
          'Convert the sample to OBJ for a graphics tool. Check the scale and orientation after import.',
        result: 'plate.obj · vertices and faces',
        calls: ['POST /file/conversion/step/obj'],
      },
    ],
  },
  {
    title: 'Geometry Analysis',
    api: 'File Format API',
    guide: 'api-analysis',
    paths: ['/file'],
    description: 'Measure a part without changing the file.',
    tasks: [
      {
        name: 'Fit checks',
        hint: 'Get a part’s bounding box',
        label: 'Check whether a part fits',
        title: 'Will the plate fit?',
        description:
          'Compare the dimensions of plate.step with an 85 × 45 × 6 mm box. Centered in this orientation, the plate has 0.5 mm of space above and below it.',
        result: '80 × 40 × 5 mm',
        calls: ['POST /file/bounding-box'],
      },
      {
        name: 'Mass properties',
        hint: 'Find mass and balance',
        label: 'Find mass and balance',
        title: 'How much does the plate weigh?',
        description:
          'Use plate.step and a material density of 2,700 kg/m³. Choose grams for the output. When the job is complete, read the mass and check its unit.',
        result: '42.44 g',
        calls: ['POST /file/mass', 'POST /file/center-of-mass'],
      },
      {
        name: 'Volume and area',
        hint: 'Estimate material and finish',
        label: 'Estimate material and finish',
        title: 'How much material will I need?',
        description:
          'Use volume to estimate how much material the part contains and surface area to estimate how much coating it needs.',
        result: '≈ 15.72 cm³ · 76.8 cm²',
        calls: ['POST /file/volume', 'POST /file/surface-area'],
      },
    ],
  },
  {
    guide: 'api-manufacturing',
    paths: [
      '/user/factory',
      '/org/factory',
      '/user/addresses',
      '/org/addresses',
      '/user/address-verifications',
    ],
    title: 'Manufacturing',
    api: 'Factory endpoints',
    description:
      'Browse materials and finishes, track a job by ID or check the total for a published quote.',
    tasks: [
      {
        name: 'Materials & finishes',
        label: 'Browse materials and finishes',
        hint: 'Browse available options',
        title: 'Which options can I choose?',
        description:
          'Check the two catalogs for the names of the materials and finishes Zoo currently offers.',
        result: 'Material and finish names',
        calls: ['GET /user/factory/materials', 'GET /user/factory/finishes'],
      },
      {
        name: 'Quotes',
        label: 'Read a published quote',
        hint: 'Review a published quote',
        title: 'What will the job cost?',
        description:
          'Supply job_id and quote_id in the path and payment_attempt_id in the query. New quotes show the full price. Only earlier invoices support use_credits.',
        result: 'Price, shipping, tax and checkout total',
        calls: ['GET /user/factory/jobs/{job_id}/quotes/{quote_id}'],
      },
      {
        name: 'Job status',
        label: 'Check job status',
        hint: 'Track a machining job',
        title: 'Where is my part in the process?',
        description:
          'Use your job ID to see the current status and specifications. For a team job, use the organization endpoint.',
        result: 'job.status',
        calls: [
          'GET /user/factory/jobs/{job_id}',
          'GET /org/factory/jobs/{job_id}',
        ],
      },
    ],
  },
] as const

export type APIWorkflow = (typeof apiWorkflows)[number]

export const platformTopics = [
  {
    title: 'Projects and sharing',
    paths: [
      '/projects',
      '/user/projects',
      '/user/project-libraries',
      '/org/projects',
      '/user/shortlinks',
      '/org/shortlinks',
    ],
  },
  { title: 'Datasets', paths: ['/org/datasets', '/org/dataset'] },
  {
    title: 'Sign-in and access',
    paths: [
      '/oauth2',
      '/user/oauth2',
      '/org/oauth2',
      '/user/api-tokens',
      '/org/service-accounts',
      '/org/saml',
      '/user/session',
    ],
  },
  {
    title: 'Billing and plans',
    paths: ['/user/payment', '/org/payment', '/org/billing', '/user/billing'],
  },
  {
    title: 'Jobs and activity',
    paths: [
      '/execution',
      '/async',
      '/user/api-calls',
      '/org/api-calls',
      '/user/events',
    ],
  },
  { title: 'Unit conversion', paths: ['/unit'] },
  { title: 'Service information', paths: ['/', '/ping', '/announcements'] },
  { title: 'Accounts and teams', paths: ['/user', '/org'] },
]

const topics = [...apiWorkflows, ...platformTopics]

// Match the most specific path, so /org/factory wins over /org.
function topicForPath(path: string) {
  let best: (typeof topics)[number] | undefined
  let length = 0
  for (const topic of topics) {
    for (const prefix of topic.paths) {
      if (
        prefix.length > length &&
        (path === prefix || path.startsWith(prefix + '/'))
      ) {
        length = prefix.length
        best = topic
      }
    }
  }
  return best
}

export const deliveryAddresses = {
  name: 'Delivery addresses',
  label: 'Find a delivery address',
  result: 'Saved addresses or verification status',
  title: 'Where should the finished part go?',
  description:
    'List saved addresses for yourself or your organization. The verification request checks a U.S. address without saving it.',
  calls: [
    'GET /user/addresses',
    'GET /org/addresses',
    'POST /user/address-verifications',
  ],
}

export const developerDocs = 'https://zoo.dev/docs/developer-tools/'
function endpoint(call: string, title: string, href: string | undefined) {
  const path = call.slice(call.indexOf(' ') + 1)
  return { call, title, topic: topicForPath(path)?.title, href }
}

export const bundledEndpoints = Object.entries(catalog).map(
  ([call, [href, title]]) =>
    endpoint(call, title ?? call, href ? 'https://zoo.dev' + href : undefined)
)

const awaitingDocs = new Set(
  bundledEndpoints.filter((item) => !item.href).map((item) => item.call)
)

// Match KittyCAD/website's lib/toURLPart for published API docs.
function docsLink(tag: string, summary: string) {
  const url = new URL(developerDocs + 'api/' + tag + '/')
  url.pathname += summary
    .toLowerCase()
    .replace(/[ /\\]/g, '-')
    .replace(/\.$/, '')
  return url.href
}

export function schemaEndpoints(schema: unknown) {
  const endpoints: typeof bundledEndpoints = []
  if (!isRecord(schema) || !isRecord(schema.paths)) return endpoints
  for (const [path, methods] of Object.entries(schema.paths)) {
    if (!path.startsWith('/') || !isRecord(methods)) continue
    for (const [method, operation] of Object.entries(methods)) {
      if (
        !/^(get|post|put|patch|delete|head|options|trace)$/.test(method) ||
        !isRecord(operation)
      )
        continue
      const { summary, tags } = operation
      if (
        typeof summary !== 'string' ||
        !summary.trim() ||
        !isArray(tags) ||
        !tags.length ||
        !tags.every(
          (tag): tag is string =>
            typeof tag === 'string' && /^[a-z0-9-]+$/.test(tag)
        ) ||
        tags.includes('hidden') ||
        tags.includes('beta')
      )
        continue
      const tag = [...tags].sort()[0]
      const call = method.toUpperCase() + ' ' + path
      const href = awaitingDocs.has(call) ? undefined : docsLink(tag, summary)
      endpoints.push(endpoint(call, summary, href))
    }
  }
  return endpoints
}

export function docsFor(call: string, endpoints: typeof bundledEndpoints) {
  const key = call
    .replace(/^WebSocket /, 'GET ')
    .replace(
      /^POST \/file\/conversion\/.+$/,
      'POST /file/conversion/{src_format}/{output_format}'
    )
  return endpoints.find((endpoint) => endpoint.call === key)?.href
}
