import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const readSource = relativePath => fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8');

const packageManifest = JSON.parse(readSource('package.json'));
const packageLock = JSON.parse(readSource('package-lock.json'));
const viteSource = readSource('vite.config.js');
const indexSource = readSource('index.html');
const adminSource = readSource('src/pages/Admin.jsx');

const removedLegacyPaths = [
  'base44',
  'src/api/base44Client.js',
  'src/lib/app-params.js',
  'src/components/equipment/EquipmentFormDialog.jsx',
  'src/components/equipment/EquipmentLogDialog.jsx',
  'src/components/jobs/JobFormDialog.jsx',
  'src/components/layout/AppLayout.jsx',
  'src/components/messages/ComposeMessageDialog.jsx',
  'src/components/timesheets/TimesheetEntryDialog.jsx',
  'src/pages/Onboarding.jsx',
];

const walkSources = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const absolutePath = path.join(directory, entry.name);
  if (entry.isDirectory()) return walkSources(absolutePath);
  if (!/\.(?:js|jsx|ts|tsx)$/.test(entry.name)) return [];
  return [absolutePath];
});

test('package manifest and lockfile contain no Base44 dependency or project identity', () => {
  assert.equal(packageManifest.name, 'onsite-work-web');
  assert.equal(packageManifest.dependencies['@base44/sdk'], undefined);
  assert.equal(packageManifest.dependencies['@base44/vite-plugin'], undefined);
  assert.equal(packageLock.name, 'onsite-work-web');
  assert.equal(packageLock.packages[''].name, 'onsite-work-web');
  assert.equal(packageLock.packages['node_modules/@base44/sdk'], undefined);
  assert.equal(packageLock.packages['node_modules/@base44/vite-plugin'], undefined);
});

test('Vite retains React and the Development Supabase guard without Base44 hooks', () => {
  assert.match(viteSource, /createSupabaseDevelopmentGuard\(\)/);
  assert.match(viteSource, /react\(\)/);
  assert.match(viteSource, /DEVELOPMENT_SUPABASE_PROJECT_REF/);
  assert.match(viteSource, /'@': resolve\(process\.cwd\(\), 'src'\)/);
  assert.doesNotMatch(viteSource, /@base44|base44\(|BASE44_|analyticsTracker|navigationNotifier|visualEditAgent/);
});

test('Pre-Start report viewing and CSV remain while remote email execution is disabled', () => {
  assert.match(adminSource, /const exportPreStartsCSV = \(\) =>/);
  assert.match(adminSource, /a\.download = `pre-starts/);
  assert.match(adminSource, /Email unavailable/);
  assert.match(adminSource, /Email delivery is not configured\. Export the CSV to share this report\./);
  assert.doesNotMatch(adminSource, /SendEmail|handlePreStartEmailExport|base44Client/);
});

test('Base44-hosted icons are replaced by a local On-Site asset', () => {
  assert.match(indexSource, /href="\/onsite-icon\.svg"/);
  assert.doesNotMatch(indexSource, /media\.base44\.com/);
  assert.equal(fs.existsSync(path.join(repositoryRoot, 'public/onsite-icon.svg')), true);
});

test('obsolete Base44 client, token parser, dialogs, functions and entities are absent', () => {
  for (const relativePath of removedLegacyPaths) {
    assert.equal(fs.existsSync(path.join(repositoryRoot, relativePath)), false, relativePath);
  }
});

test('reachable source contains no Base44 SDK, service, token or asset boundary', () => {
  const forbidden = /@base44\/|media\.base44\.com|VITE_BASE44_|BASE44_LEGACY|base44Client|base44_access_token|clear_access_token|integrations\.Core\.SendEmail|base44\.(?:auth|entities|integrations)/;
  const violations = walkSources(path.join(repositoryRoot, 'src'))
    .filter(filePath => forbidden.test(fs.readFileSync(filePath, 'utf8')))
    .map(filePath => path.relative(repositoryRoot, filePath));

  assert.deepEqual(violations, []);
});
