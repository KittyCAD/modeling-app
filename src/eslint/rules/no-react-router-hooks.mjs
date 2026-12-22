const ROUTER_MODULE = 'react-router-dom'

/**
 * Router hooks expose serialized browser state to application consumers.
 * Keep existing dependencies visible through local migration exceptions.
 */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Keep application state independent of react-router-dom hooks.',
    },
    schema: [],
    messages: {
      browserState:
        'Read navigation inputs at the app boundary. Use a feature action instead of observing the browser address or editing history.',
      routerHook:
        'Do not import or re-export {{name}} from react-router-dom. Read and change application state directly; keep URL parsing and publication at the browser boundary.',
      opaqueRouterImport:
        'Use explicit named imports or exports from react-router-dom so router hook dependencies can be enumerated.',
    },
  },
  create(context) {
    function checkSpecifiers(node) {
      if (node.source?.value !== ROUTER_MODULE) return

      for (const specifier of node.specifiers) {
        if (
          specifier.type === 'ImportNamespaceSpecifier' ||
          specifier.type === 'ImportDefaultSpecifier'
        ) {
          context.report({ node: specifier, messageId: 'opaqueRouterImport' })
          continue
        }

        const imported = specifier.imported ?? specifier.local
        const name = imported.name ?? imported.value
        if (typeof name === 'string' && name.startsWith('use')) {
          context.report({
            node: specifier,
            messageId: 'routerHook',
            data: { name },
          })
        }
      }
    }

    function checkOpaqueImport(node) {
      if (node.source?.value === ROUTER_MODULE) {
        context.report({ node, messageId: 'opaqueRouterImport' })
      }
    }

    // Startup, platform detection, and the temporary router adapter own browser access.
    const filename = context.filename.replaceAll('\\', '/')
    const boundary =
      /(?:^|\/)src\/(?:index\.tsx|env\.ts|lib\/navigation\/browser\.ts|registry\/extensions\/router\/index\.ts)$/.test(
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
      ImportDeclaration: checkSpecifiers,
      ExportNamedDeclaration: checkSpecifiers,
      ExportAllDeclaration: checkOpaqueImport,
      ImportExpression: checkOpaqueImport,
    }
  },
}

export default rule
