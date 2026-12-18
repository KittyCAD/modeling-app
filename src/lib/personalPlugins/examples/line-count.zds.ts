import type { Plugin } from '@zoo/zds-plugin'

export default {
  metadata: {
    id: 'line-count',
    name: 'Line count',
    version: '1.0.0',
    apiVersion: 1,
    permissions: [
      'document.read',
      'document.runAutomatically',
      'document.write',
    ],
  },
  activate(zds) {
    zds.contribute('executor', {
      id: 'count',
      matches: '.md',
      run: ({ text }) => (text ? text.split('\n').length : 0),
    })
    zds.contribute('editorView', {
      id: 'line-count',
      title: 'Line count',
      matches: '.md',
      executor: 'count',
      runAutomatically: true,
      render: ({ result }) => ({
        pages: [
          {
            blocks: [
              {
                kind: 'heading',
                text: `${result} ${result === 1 ? 'line' : 'lines'}`,
              },
            ],
          },
        ],
      }),
      edit: {
        title: 'Append blank line',
        run: ({ document }) => ({
          revision: document.revision,
          changes: [
            {
              from: document.text.length,
              to: document.text.length,
              insert: '\n',
            },
          ],
        }),
      },
    })
  },
} satisfies Plugin
