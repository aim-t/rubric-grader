// Stand-in for @forge/resolver that exposes the defined functions for direct calls.
const definitions = {};
class Resolver {
  define(name, fn) {
    definitions[name] = fn;
  }
  getDefinitions() {
    return definitions;
  }
}
module.exports = { __esModule: true, default: Resolver, definitions };
