// Expo's own preset. One addition, for tests only: music-metadata loads each format's parser with `import()`, which
// Metro handles in the app but Jest cannot run without experimental flags, so under Jest `import(x)` becomes a
// resolved require. The app bundle is untouched.
// Always: file-type (read by music-metadata) writes regexes with the `v` flag, which Hermes cannot compile, so the
// iPhone build failed at the bundle step; this rewrites them into plain regexes Hermes understands.
module.exports = function (api) {
  const test = api.env('test');
  api.cache.using(() => test);
  const importToRequire = ({ types: t }) => ({
    visitor: {
      CallExpression(path) {
        if (path.node.callee.type !== 'Import') return;
        const req = t.callExpression(t.identifier('require'), path.node.arguments.slice(0, 1));
        path.replaceWith(t.callExpression(t.memberExpression(t.identifier('Promise'), t.identifier('resolve')), [req]));
      },
    },
  });
  // In the app: file-type's Node-only `fromFile` loads strtok3 with `import(variable)`, which Hermes cannot compile
  // (the iPhone build failed on it). The app never calls it, so a non-literal import() becomes a rejected promise.
  // Literal imports, which Metro splits itself, are left alone.
  const noRuntimeImport = ({ types: t }) => ({
    visitor: {
      CallExpression(path) {
        if (path.node.callee.type !== 'Import' || path.node.arguments[0]?.type === 'StringLiteral') return;
        const err = t.newExpression(t.identifier('Error'), [t.stringLiteral('import() of a runtime name is not available in the app')]);
        path.replaceWith(t.callExpression(t.memberExpression(t.identifier('Promise'), t.identifier('reject')), [err]));
      },
    },
  });
  return {
    presets: ['babel-preset-expo'],
    plugins: ['@babel/plugin-transform-unicode-sets-regex', test ? importToRequire : noRuntimeImport],
  };
};
