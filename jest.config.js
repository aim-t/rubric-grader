// Babel config lives here (not in babel.config.js) so it cannot affect the Forge bundler.
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  transform: {
    '\\.[jt]sx?$': ['babel-jest', { configFile: false, babelrc: false, presets: [['@babel/preset-env', { targets: { node: 'current' } }]] }],
  },
  clearMocks: true,
};
