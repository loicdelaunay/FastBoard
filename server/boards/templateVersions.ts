import { gunzipSync, gzipSync } from "node:zlib";
import type { BoardElement } from "../../shared/boards.ts";
import { nowIso, type Db } from "../db/database.ts";
import { sanitizeElements } from "./elements.ts";
import { readBoardVersion } from "./versions.ts";

/**
 * Versions des modèles remises aux copies. Une copie retient la version du modèle d'où elle vient (`tpl.v`, la date
 * d'enregistrement du modèle) ; pour reprendre les changements du modèle sans perdre ceux faits sur la copie, il faut
 * le contenu exact de cette version (la base de la fusion à trois). L'historique du tableau ne suffit pas : il range
 * les enregistrements rapprochés dans une même version et oublie les plus anciennes.
 */
export const TEMPLATE_VERSION_LIMITS = { perTemplate: 200 } as const;

/** Note le contenu d'un modèle remis sous la version `version` (une seule fois par version). */
export function recordTemplateVersion(
  db: Db,
  templateId: number,
  version: string,
  elements: readonly BoardElement[],
): void {
  if (
    db.get(
      "SELECT 1 FROM board_template_versions WHERE template_id = ? AND version = ?",
      templateId,
      version,
    )
  )
    return;
  db.run(
    "INSERT OR IGNORE INTO board_template_versions (template_id, version, elements, created_at) VALUES (?, ?, ?, ?)",
    templateId,
    version,
    gzipSync(JSON.stringify(elements)),
    nowIso(),
  );
  db.run(
    "DELETE FROM board_template_versions WHERE template_id = ? AND id NOT IN (SELECT id FROM board_template_versions WHERE template_id = ? ORDER BY id DESC LIMIT ?)",
    templateId,
    templateId,
    TEMPLATE_VERSION_LIMITS.perTemplate,
  );
}

/**
 * Contenu d'un modèle à la version `version` : exact s'il a été noté en la remettant, sinon (copie plus ancienne que
 * ce registre) l'état de l'historique à cette date, au plus près ; `null` si rien ne s'en approche.
 */
export function templateVersion(
  db: Db,
  templateId: number,
  version: string,
): { elements: BoardElement[]; exact: boolean } | null {
  const row = db.get<{ elements: Uint8Array }>(
    "SELECT elements FROM board_template_versions WHERE template_id = ? AND version = ?",
    templateId,
    version,
  );
  if (row) {
    try {
      return {
        elements: sanitizeElements(
          JSON.parse(gunzipSync(row.elements).toString("utf8")) as unknown[],
        ),
        exact: true,
      };
    } catch {
      // Contenu illisible : on se rabat sur l'historique.
    }
  }
  const nearest = db.get<{ id: number }>(
    "SELECT id FROM board_versions WHERE board_id = ? AND created_at <= ? ORDER BY created_at DESC, id DESC LIMIT 1",
    templateId,
    version,
  );
  const found = nearest ? readBoardVersion(db, templateId, nearest.id) : null;
  return found ? { elements: found.elements, exact: false } : null;
}
