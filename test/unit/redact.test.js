import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { redact, redactDeep } from '../../src/util/redact.js';

test('redacts key=value secrets, flags, URL credentials and token shapes', () => {
  assert.equal(redact('NPM_TOKEN=abc123 npm ci'), 'NPM_TOKEN=[REDACTED] npm ci');
  assert.equal(redact('deploy --token s3cr3t'), 'deploy --token [REDACTED]');
  assert.equal(redact('git clone https://user:pass@example.com/r.git'), 'git clone https://[REDACTED]@example.com/r.git');
  assert.ok(!redact('ghp_' + 'a'.repeat(36)).includes('ghp_'));
  assert.ok(!redact('key sk-' + 'b'.repeat(40)).includes('sk-b'));
  assert.equal(redact('npm ci --ignore-scripts'), 'npm ci --ignore-scripts');
});

test('replaces the home directory', () => {
  assert.equal(redact(os.homedir() + '/project'), '~/project');
});

test('redactDeep walks objects and arrays', () => {
  const r = redactDeep({ a: ['password=x'], b: { c: 1 } });
  assert.deepEqual(r, { a: ['password=[REDACTED]'], b: { c: 1 } });
});
