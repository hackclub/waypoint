import { formatWithOptions } from 'node:util';

// Production logs are read outside the admin workspace, so they must not carry
// participant identities or credentials. Provider errors and stack traces can
// quote either, which is why this runs on every line and not at each call site.
const rules = [
  [/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi, '[email]'],
  [/\bBearer\s+[^\s'",}]+/gi, 'Bearer [secret]'],
  [/\bx(?:ox[a-z]|app)-[A-Za-z0-9-]+/g, '[secret]'],
  [/\bpat[A-Za-z0-9]{14}\.[A-Za-z0-9]+/g, '[secret]'],
  [/\bv1\.[\w-]{16}\.[\w-]{22}\.[\w-]+/g, '[secret]'],
  [/([?&](?:code|state|token|access_token|client_secret)=)[^&\s'"]+/gi, '$1[secret]'],
  // Slack member IDs. Requiring a digit leaves ordinary capitalised words alone.
  [/\b[UW](?=[A-Z]*\d)[A-Z0-9]{7,}\b/g, '[member]'],
];

export const redact = (text) => rules.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), String(text));

export function installSafeLogging(target = console) {
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    const write = target[level].bind(target);
    target[level] = (...values) => write('%s', redact(formatWithOptions({ colors: false }, ...values)));
  }
}
