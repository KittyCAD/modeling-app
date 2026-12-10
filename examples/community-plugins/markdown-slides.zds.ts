import type {
  Activate,
  CustomDocumentView,
  CustomViewNode,
  Plugin,
} from '@zoo/zds-plugin'

const slideView: CustomDocumentView = {
  documentTheme: true,
  render({ page, pageCount, presenting, running, canEdit }) {
    const previous: CustomViewNode = {
      kind: 'button',
      text: 'Previous',
      action: 'previous',
      disabled: page === 0,
      icon: presenting ? 'previous' : undefined,
    }
    const next: CustomViewNode = {
      kind: 'button',
      text: 'Next',
      action: 'next',
      disabled: page + 1 >= pageCount,
      icon: presenting ? 'next' : undefined,
    }
    const position: CustomViewNode = {
      kind: 'text',
      text: running
        ? 'Rendering slides…'
        : pageCount
          ? `Slide ${page + 1} of ${pageCount}`
          : 'No slides',
      status: true,
      visuallyHidden: presenting,
    }
    const canvas: CustomViewNode = {
      kind: 'group',
      layout: 'canvas',
      className: 'reveal',
      children: [
        {
          kind: 'group',
          layout: 'stage',
          className: 'slides',
          children: [{ kind: 'page' }],
        },
      ],
    }
    if (presenting) {
      return {
        kind: 'group',
        className: 'slides-container',
        layout: 'column',
        children: [
          {
            ...canvas,
            children: [
              ...canvas.children,
              {
                kind: 'group',
                layout: 'overlay-top',
                children: [
                  {
                    kind: 'button',
                    text: 'Exit presentation',
                    action: 'exit',
                    icon: 'close',
                  },
                ],
              },
              {
                kind: 'group',
                layout: 'overlay',
                children: [
                  ...(page > 0 ? [previous] : []),
                  position,
                  ...(page + 1 < pageCount ? [next] : []),
                ],
              },
              ...(pageCount > 1
                ? [
                    {
                      kind: 'progress' as const,
                      label: 'Presentation progress',
                      value: page,
                      max: pageCount - 1,
                    },
                  ]
                : []),
            ],
          },
        ],
      }
    }
    return {
      kind: 'group',
      className: 'slides-container',
      layout: 'column',
      children: [
        {
          kind: 'group',
          layout: 'toolbar',
          children: [
            previous,
            position,
            next,
            {
              kind: 'group',
              layout: 'row',
              className: 'ml-auto',
              children: [
                {
                  kind: 'button',
                  text: 'Add slide',
                  action: 'append',
                  disabled: !canEdit,
                },
                {
                  kind: 'button',
                  text: 'Present',
                  action: 'present',
                  disabled: !pageCount,
                },
              ],
            },
          ],
        },
        canvas,
      ],
    }
  },
  onAction({ action, page, pageCount }) {
    switch (action) {
      case 'present':
        return { type: 'present' }
      case 'exit':
        return { type: 'exit' }
      case 'append':
        return { type: 'edit' }
      case 'previous':
        return page > 0 ? { type: 'page', page: page - 1 } : null
      case 'next':
        return page + 1 < pageCount ? { type: 'page', page: page + 1 } : null
      case 'first':
        return pageCount > 0 ? { type: 'page', page: 0 } : null
      case 'last':
        return pageCount > 0 ? { type: 'page', page: pageCount - 1 } : null
      default:
        return null
    }
  },
}

const activate: Activate = (zds) => {
  zds.contribute('executor', {
    id: 'split',
    matches: '.md',
    run: ({ text }) => {
      const pages: { from: number; to: number }[] = []
      let from = 0
      for (const separator of text.matchAll(/^---[ \t]*\r?$/gm)) {
        if (text.slice(from, separator.index).trim())
          pages.push({ from, to: separator.index })
        from = separator.index + separator[0].length
      }
      if (text.slice(from).trim()) pages.push({ from, to: text.length })
      return pages
    },
  })

  zds.contribute('editorView', {
    id: 'slides',
    title: 'Plugin slides',
    matches: '.md',
    executor: 'split',
    runAutomatically: true,
    inlineEditing: true,
    customView: slideView,
    render: ({ result }) => ({
      pages: Array.isArray(result)
        ? result.flatMap((page) =>
            page &&
            typeof page === 'object' &&
            'from' in page &&
            'to' in page &&
            typeof page.from === 'number' &&
            typeof page.to === 'number'
              ? [
                  {
                    blocks: [
                      { kind: 'markdown', from: page.from, to: page.to },
                    ],
                  },
                ]
              : []
          )
        : [],
    }),
    edit: {
      title: 'Add slide',
      run: ({ document }) => ({
        revision: document.revision,
        changes: [
          {
            from: document.text.length,
            to: document.text.length,
            insert:
              (document.text.trim() ? '\n\n---\n\n' : '') + '## Draft slide\n',
          },
        ],
      }),
    },
  })
}

export default {
  metadata: {
    id: 'markdown-slide-example',
    name: 'Markdown slide example',
    description:
      'Split a Markdown document into pages and append a draft slide.',
    apiVersion: 1,
    permissions: [
      'document.read',
      'document.runAutomatically',
      'document.write',
    ],
  },
  activate,
} satisfies Plugin
