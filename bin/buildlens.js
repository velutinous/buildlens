#!/usr/bin/env node
import { main } from '../src/cli.js';

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`buildlens: unexpected error: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 2;
  },
);
