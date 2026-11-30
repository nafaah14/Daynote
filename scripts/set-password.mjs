#!/usr/bin/env node
/**
 * Sets a new password for a Daybook account, for when it's forgotten.
 *
 *   npm run set-password -- <email>            (the live database)
 *   npm run set-password -- <email> --local    (the local one)
 *
 * Asks for the password twice without showing it, hashes it here (same PBKDF2 as
 * functions/_lib/session.js) and writes only the hash to D1 via wrangler. Every device
 * signed in to that account is signed out.
 */
import { execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../functions/_lib/session.js';

const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith('--'))?.trim().toLowerCase();
const where = args.includes('--local') ? '--local' : '--remote';
if (!email || !email.includes('@')) {
  console.error('Usage: npm run set-password -- <email> [--local]');
  process.exit(1);
}

// One reader for both questions, lines queued as they come (typed or piped). What's typed
// isn't echoed — only the questions are written.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
rl._writeToOutput = () => {};
const lines = [];
const waiting = [];
rl.on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l)));
rl.on('close', () => waiting.splice(0).forEach((w) => w('')));
function askHidden(question) {
  process.stdout.write(question);
  return new Promise((resolve) => {
    const done = (l) => { process.stdout.write('\n'); resolve(l); };
    if (lines.length) done(lines.shift()); else waiting.push(done);
  });
}

// wrangler's own script, run by this node — no shell, so the SQL stays one argument on Windows too.
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const d1 = (sql) => execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'daynote', where, '--json', '--command', sql], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
});
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

const found = JSON.parse(d1(`SELECT id FROM users WHERE email = ${q(email)}`))[0]?.results?.[0];
if (!found) {
  console.error(`No account with the email ${email}.`);
  process.exit(1);
}

const pw = await askHidden('New password (at least 8 characters): ');
if (pw.length < 8) { console.error('Too short — nothing changed.'); process.exit(1); }
if ((await askHidden('Type it again: ')) !== pw) { console.error("They don't match — nothing changed."); process.exit(1); }

rl.close();
const hash = await hashPassword(pw);
d1(`UPDATE users SET password_hash = ${q(hash)}, updated_at = ${q(new Date().toISOString())} WHERE id = ${q(found.id)};
    DELETE FROM sessions WHERE user_id = ${q(found.id)};
    DELETE FROM sign_in_log WHERE email = ${q(email)};`);
console.log(`Password set for ${email}. Sign in to Daybook with it.`);
