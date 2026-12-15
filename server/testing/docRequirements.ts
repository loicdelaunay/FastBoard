import { sameDocRequirement, type TestDocRequirement } from '../../shared/testDocTargets.ts';
import type { AppContext } from '../context.ts';
import { docRole } from '../docs/store.ts';
import { badRequest } from '../http/errors.ts';
import type { AuthUser } from '../services/access.ts';

/**
 * Exigences d'une procédure portées par un document : vérifiées quand on les pose ou les change. La note doit être
 * lisible par la personne, et sa version étiquetée ; la dernière version (`latest`) seulement si l'espace de tests le
 * permet. Une exigence déjà là reste telle quelle, même si le réglage de l'espace a changé depuis.
 */
export function checkDocRequirements(ctx: AppContext, user: AuthUser, spaceId: number, before: readonly TestDocRequirement[], after: readonly TestDocRequirement[]): void {
  const { db } = ctx;
  const allowLatest = db.get<{ on: number }>('SELECT allow_latest AS "on" FROM test_spaces WHERE id = ?', spaceId)?.on === 1;
  for (const requirement of after) {
    if (before.some((previous) => sameDocRequirement(previous, requirement))) continue;
    const node = db.get<{ space_id: number; kind: string; deleted_at: string | null }>('SELECT space_id, kind, deleted_at FROM doc_nodes WHERE id = ?', requirement.nodeId);
    if (!node || node.deleted_at || node.kind !== 'markdown' || !docRole(db, user, node.space_id)) {
      throw badRequest('Document introuvable : choisissez une note de la documentation que vous pouvez lire.');
    }
    if (requirement.versionId === null) {
      if (!allowLatest) throw badRequest('Cet espace de tests exige une version étiquetée du document (spec:v1) : « latest » n’y est pas autorisé.');
      continue;
    }
    const version = db.get<{ tag: string | null }>('SELECT tag FROM doc_versions WHERE id = ? AND node_id = ?', requirement.versionId, requirement.nodeId);
    if (!version?.tag) throw badRequest('Version étiquetée introuvable pour ce document : étiquetez la version voulue de la note.');
  }
}
