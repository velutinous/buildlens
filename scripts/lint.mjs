// Dependency-free lint: syntax-checks every source file and enforces a few
// project rules that matter for safety and honesty of the output.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dirs = ['bin', 'src', 'test', 'examples', 'scripts'];
const files = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|cjs|mjs)$/.test(e.name)) files.push(p);
  }
};
for (const d of dirs) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));

const problems = [];
const rules = [
  { re: /\.innerHTML\s*=|insertAdjacentHTML|document\.write\(/, where: /src\/report\//, msg: 'report code must insert values with textContent, not HTML' },
  { re: /\beval\(|new Function\(/, where: /src\//, msg: 'no eval / new Function' },
  { re: /\bshell:\s*true\b/, where: /src\//, msg: 'spawn without a shell; pass arguments as an array' },
  { re: /[ \t]+$/m, where: /./, msg: 'trailing whitespace' },
  { re: /\bdebugger;/, where: /./, msg: 'leftover debugger statement' },
  { re: /\.only\(/, where: /test\//, msg: 'focused test (.only) left in' },
];

for (const f of files) {
  const rel = path.relative(root, f);
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    problems.push(`${rel}: syntax error\n${e.stderr}`);
    continue;
  }
  const src = fs.readFileSync(f, 'utf8');
  for (const r of rules) {
    if (!r.where.test(rel)) continue;
    const lines = src.split('\n');
    lines.forEach((line, i) => {
      if (r.re.test(line)) problems.push(`${rel}:${i + 1}: ${r.msg}`);
    });
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s) in ${files.length} files`);
  process.exit(1);
}
console.log(`lint: ${files.length} files ok`);
