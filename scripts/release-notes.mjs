/**
 * Notes d'une release GitHub, écrites sur la sortie standard (utilisé par .github/workflows/build.yml).
 *
 *   node scripts/release-notes.mjs [tag de la release précédente, ex. v2.42.0]
 *
 * Si `docs/releases/v<version>.md` existe, ce sont ces notes rédigées à la main. Sinon, elles sont tirées du journal
 * (`shared/changelog.ts`) : tout ce qui a changé depuis la release précédente, rangé par catégorie.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const written = path.join(root, 'docs', 'releases', `v${version}.md`);
if (fs.existsSync(written)) {
  process.stdout.write(fs.readFileSync(written, 'utf8'));
  process.exit(0);
}

const { CHANGELOG } = await import(path.join(root, 'shared', 'changelog.ts'));
const parse = (value) => value.replace(/^v/, '').split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  for (let index = 0; index < 3; index++) if (x[index] !== y[index]) return x[index] > y[index];
  return false;
};
const previous = process.argv[2]?.trim() || null;
const releases = CHANGELOG.filter((release) => !newer(release.version, version) && (!previous || newer(release.version, previous)));

const sections = [
  ['Nouveauté', 'Nouveautés'],
  ['Amélioration', 'Améliorations'],
  ['Correction', 'Corrections'],
  ['Sécurité', 'Sécurité'],
];
const lines = [];
if (previous && releases.length > 1) lines.push(`Cette version regroupe tout ce qui a changé depuis la ${previous.replace(/^v/, '')}.`, '');
for (const [category, title] of sections) {
  const items = releases.flatMap((release) => release.changes.filter((change) => change.category === category).map((change) => `- ${change.text}${releases.length > 1 ? ` (${release.version})` : ''}`));
  if (items.length) lines.push(`## ${title}`, '', ...items, '');
}
lines.push(
  '## Installation',
  '',
  'Téléchargez l’exécutable de votre système ci-dessous (`FastBoard-win-x64.exe` pour Windows, `FastBoard-linux-x64` pour Linux) et lancez-le : il est autonome. La base passe d’elle-même à la nouvelle version au premier lancement.',
  '',
  'L’exécutable n’est pas signé : Windows SmartScreen peut demander une confirmation au premier lancement.',
  '',
);
process.stdout.write(lines.join('\n'));
