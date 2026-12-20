// In-memory stand-in for @forge/kvs with cursor pagination.
const store = new Map();
const queries = [];

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const WhereConditions = {
  beginsWith: (prefix) => ({ condition: 'BEGINS_WITH', values: [prefix] }),
};

function query() {
  const state = { prefix: '', limit: 10, cursor: undefined };
  const builder = {
    where(field, cond) {
      if (field !== 'key' || cond.condition !== 'BEGINS_WITH') throw new Error('unsupported where');
      state.prefix = cond.values[0];
      return builder;
    },
    limit(n) {
      state.limit = n;
      return builder;
    },
    cursor(c) {
      state.cursor = c;
      return builder;
    },
    async getMany() {
      queries.push({ ...state });
      const keys = [...store.keys()].filter((k) => k.startsWith(state.prefix)).sort();
      const start = state.cursor ? Number(state.cursor) : 0;
      const slice = keys.slice(start, start + state.limit);
      const end = start + slice.length;
      return {
        results: slice.map((key) => ({ key, value: clone(store.get(key)) })),
        nextCursor: end < keys.length ? String(end) : undefined,
      };
    },
  };
  return builder;
}

const kvs = {
  get: jest.fn(async (k) => clone(store.get(k))),
  set: jest.fn(async (k, v) => {
    store.set(k, clone(v));
  }),
  delete: jest.fn(async (k) => {
    store.delete(k);
  }),
  query: jest.fn(query),
};

const reset = () => {
  store.clear();
  queries.length = 0;
};

module.exports = { kvs, WhereConditions, __store: store, __queries: queries, __reset: reset };
