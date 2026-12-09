// Redaction for anything BuildLens prints or stores: commands, paths and
// error messages can carry tokens or the user's home directory.
import os from 'node:os';

const SECRET_PATTERNS = [
  // key=value and --flag=value forms with secret-looking names
  /((?:token|secret|password|passwd|pwd|api[_-]?key|auth|credential|private[_-]?key)[a-z0-9_-]*\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s"']+)/gi,
  // --token value
  /(--(?:token|secret|password|api-key|auth)\s+)(\S+)/gi,
  // URLs with credentials
  /(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)@/gi,
  // well-known token shapes
  /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\b(sk-[A-Za-z0-9_-]{20,})\b/g,
  /\b(npm_[A-Za-z0-9]{30,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(xox[abposr]-[A-Za-z0-9-]{10,})\b/g,
];

export function redact(input) {
  if (input === null || input === undefined) return input;
  let s = String(input);
  s = s.replace(SECRET_PATTERNS[0], (_, k) => `${k}[REDACTED]`);
  s = s.replace(SECRET_PATTERNS[1], (_, k) => `${k}[REDACTED]`);
  s = s.replace(SECRET_PATTERNS[2], (_, scheme) => `${scheme}[REDACTED]@`);
  for (const re of SECRET_PATTERNS.slice(3)) s = s.replace(re, '[REDACTED]');
  const home = os.homedir();
  if (home && home.length > 1) s = s.split(home).join('~');
  return s;
}

/** Deeply redact all string values of a JSON-able value. */
export function redactDeep(value) {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v);
    return out;
  }
  return value;
}
