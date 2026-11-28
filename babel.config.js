// Expo's own preset. One addition, for tests only: music-metadata loads each format's parser with `import()`, which
// Metro handles in the app but Jest cannot run without experimental flags, so under Jest `import(x)` becomes a
// resolved require. The app bundle is untouched.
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
  return { presets: ['babel-preset-expo'], plugins: test ? [importToRequire] : [] };
};
