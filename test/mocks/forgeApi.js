// Stand-in for @forge/api. The real `route` is kept so URL encoding is tested for real.
const { route } = jest.requireActual('@forge/api/out/safeUrl');

const requestConfluence = jest.fn();
const api = { asApp: jest.fn(() => ({ requestConfluence })), asUser: jest.fn(() => ({ requestConfluence })) };

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

module.exports = { __esModule: true, default: api, route, requestConfluence, jsonResponse };
