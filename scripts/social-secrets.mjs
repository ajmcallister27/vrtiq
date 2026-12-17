// Copies posting secrets from .env.social to GitHub Actions with the gh CLI.
// Secret values are passed through stdin and never printed.
//
// Usage:
//   npm run social:secrets              # push to the current GitHub repo
//   npm run social:secrets -- --dry-run # list the secret names only
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvFile } from './social-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env.social');
const values = parseEnvFile(envFile);
const dryRun = process.argv.includes('--dry-run');
const repo = process.env.GITHUB_REPOSITORY || 'ajmcallister27/vrtiq';

const REQUIRED = ['FACEBOOK_PAGE_ID', 'FACEBOOK_PAGE_ACCESS_TOKEN', 'INSTAGRAM_USER_ID'];
const OPTIONAL = ['GRAPH_API_VERSION', 'MARKETING_API_KEY', 'MARKETING_API_URL'];

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (Object.keys(values).length === 0) {
  fail('No .env.social file found. Run npm run social:connect first.');
}
const missing = REQUIRED.filter((key) => !values[key]);
if (missing.length > 0) {
  fail(`.env.social is missing: ${missing.join(', ')}. Run npm run social:connect again.`);
}

const names = [...REQUIRED, ...OPTIONAL.filter((key) => values[key])];
console.log(`GitHub repo: ${repo}`);
console.log(`Secrets to set: ${names.join(', ')}`);

if (dryRun) {
  console.log('Dry run only. Nothing was sent to GitHub.');
  process.exit(0);
}

const ghVersion = spawnSync('gh', ['--version'], { encoding: 'utf8' });
if (ghVersion.error || ghVersion.status !== 0) {
  console.error('\nThe GitHub CLI (gh) is not installed or not on PATH. Install it from https://cli.github.com/ and run `gh auth login`, or add these secrets by hand in GitHub → repo Settings → Secrets and variables → Actions:');
  for (const name of names) console.error(`  - ${name}`);
  process.exit(1);
}
const auth = spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' });
if (auth.status !== 0) {
  console.error('\ngh is not signed in. Run `gh auth login` once, then run npm run social:secrets again.');
  process.exit(1);
}

for (const name of names) {
  const result = spawnSync('gh', ['secret', 'set', name, '--repo', repo], {
    input: values[name],
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) {
    console.error(`Failed to set ${name}${result.stderr ? `: ${result.stderr.trim()}` : ''}`);
    process.exit(1);
  }
  console.log(`Set ${name}`);
}
if (!values.MARKETING_API_KEY) {
  console.warn('\nNote: MARKETING_API_KEY is not in .env.social. The scheduler needs an API key with read + social scopes. Create one in Admin → Admin accounts, add it to .env.social, and run this command again.');
}
console.log('\nDone. Open the repo on GitHub → Actions → "Scheduled social posts (Alpental + Snoqualmie West)" and run the workflow once with dry_run checked, then once with dry_run off.');
