const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Keep browser address and history reads at the navigation boundary.',
    },
    schema: [],
    messages: {
      browserState:
        'Read navigation inputs at the app boundary. Use a feature action instead of observing the browser address or editing history.',
    },
  },
  create(context) {
    // Startup, platform detection, and navigation own browser access.
    const filename = context.filename.replaceAll('\\', '/')
    const boundary =
      /(?:^|\/)src\/(?:index\.tsx|env\.ts|lib\/navigation\/(?:browser|boundary)\.ts)$/.test(
        filename
      )
    const checkBrowser =
      !boundary &&
      !/(?:^|\/)e2e\//.test(filename) &&
      !/\.(test|spec)\.[jt]sx?$/.test(filename)
    function checkBrowserState(node) {
      if (!checkBrowser) return
      const name = node.computed ? node.property.value : node.property.name
      const owner = node.object.name
      if (
        ['window', 'document', 'globalThis'].includes(owner) &&
        ['location', 'history'].includes(name)
      ) {
        const parent = node.parent
        if (name === 'location' && parent.type === 'MemberExpression') {
          const field = parent.computed
            ? parent.property.value
            : parent.property.name
          if (['origin', 'protocol', 'hostname', 'reload'].includes(field))
            return
          if (
            field === 'href' &&
            parent.parent.type === 'AssignmentExpression' &&
            parent.parent.left === parent
          )
            return
        }
        context.report({ node, messageId: 'browserState' })
      }
      if (owner !== 'location' && owner !== 'history') return
      // A feature may have a local parameter named location or history.
      for (
        let scope = context.sourceCode.getScope(node);
        scope;
        scope = scope.upper
      ) {
        if (scope.set.get(owner)?.defs.length) return
      }
      context.report({ node, messageId: 'browserState' })
    }

    return {
      MemberExpression: checkBrowserState,
    }
  },
}

export default rule
