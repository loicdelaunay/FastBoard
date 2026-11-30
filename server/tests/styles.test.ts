import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

/** Fichiers `.vue` de l'interface. */
function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return vueFiles(full);
    return entry.name.endsWith('.vue') ? [full] : [];
  });
}

describe('styles des composants', () => {
  it('n’écrit jamais « :global(…) sélecteur » : Vue n’en garde que la partie globale', () => {
    // `:global(.app-dark) .x { … }` devient `.app-dark { … }` : la règle s'appliquerait à toute la page, et jamais à `.x`.
    // Dans un style limité au composant, `.app-dark .x` suffit (seul le dernier sélecteur reçoit l'attribut du composant).
    const root = new URL('../../src', import.meta.url).pathname;
    const found: string[] = [];
    for (const file of vueFiles(root)) {
      const styles = [...readFileSync(file, 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1]!).join('\n');
      for (const match of styles.matchAll(/:global\([^)]*\)[ \t]*[^\s{,][^{]*\{/g)) found.push(`${path.relative(root, file)} : ${match[0].trim()}`);
    }
    assert.deepEqual(found, []);
  });
});
