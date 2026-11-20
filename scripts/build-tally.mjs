// Build tally (owner request 2026-11-20): totals of Claude time and tokens spent building ThoraScope, read from
// the Claude Code transcripts of this project (main sessions + subagents) under ~/.claude/projects/<project>/.
// Tokens: per API response (deduplicated by message id), input + cache write + cache read + output.
// Active time: per transcript, the sum of gaps between consecutive entries, each gap capped at GAP_CAP_MIN
// (idle time beyond the cap is not counted); wall-clock = the same over all transcripts merged (parallel agents once). Usage: `node scripts/build-tally.mjs [--since YYYY-MM-DD]`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const GAP_CAP_MIN = 10;
const root = resolve(import.meta.dirname, '..');
const dir = join(homedir(), '.claude', 'projects', root.replaceAll('/', '-'));
const sinceArg = process.argv.indexOf('--since');
const since = sinceArg > 0 ? Date.parse(process.argv[sinceArg + 1]) : 0;

function walk(d, out) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

if (!existsSync(dir)) throw new Error(`no transcripts at ${dir}`);
const seen = new Set();
const tok = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
let activeMs = 0;
let first = Infinity;
let last = 0;
let files = 0;
const all = [];
for (const file of walk(dir, [])) {
  files++;
  let prev = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const t = Date.parse(e.timestamp ?? '');
    if (!Number.isFinite(t) || t < since) continue;
    first = Math.min(first, t);
    last = Math.max(last, t);
    all.push(t);
    if (prev) activeMs += Math.min(Math.max(t - prev, 0), GAP_CAP_MIN * 60_000);
    prev = t;
    const u = e.message?.usage;
    const id = e.message?.id;
    if (!u || !id || seen.has(id)) continue;
    seen.add(id);
    tok.input += u.input_tokens ?? 0;
    tok.cacheWrite += u.cache_creation_input_tokens ?? 0;
    tok.cacheRead += u.cache_read_input_tokens ?? 0;
    tok.output += u.output_tokens ?? 0;
  }
}
all.sort((a, b) => a - b);
let wallMs = 0;
for (let i = 1; i < all.length; i++) wallMs += Math.min(all[i] - all[i - 1], GAP_CAP_MIN * 60_000);
const total = tok.input + tok.cacheWrite + tok.cacheRead + tok.output;
const m = (n) => (n / 1e6).toFixed(2) + ' M';
console.log(`transcripts ${files} · span ${new Date(first).toISOString()} → ${new Date(last).toISOString()}`);
console.log(
  `wall-clock working time ${(wallMs / 3.6e6).toFixed(1)} h (all transcripts merged, same gap cap)`,
);
console.log(
  `active agent time ${(activeMs / 3.6e6).toFixed(1)} h (gaps capped at ${GAP_CAP_MIN} min, summed per transcript)`,
);
console.log(
  `tokens total ${m(total)} = input ${m(tok.input)} + cache write ${m(tok.cacheWrite)} + cache read ${m(tok.cacheRead)} + output ${m(tok.output)} (${seen.size} responses)`,
);
