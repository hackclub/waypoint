// Preloaded into the server under test. Sends every outbound request to the
// local mock instead of Airtable, Slack, or an account provider, so security
// tests can never reach a real service.
const mock = process.env.MOCK_UPSTREAM;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(String(input));
  return realFetch(`${mock}/${url.host}${url.pathname}${url.search}`, options);
};
