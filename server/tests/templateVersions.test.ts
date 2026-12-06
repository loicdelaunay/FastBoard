import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { after, before, describe, it } from "node:test";
import * as Y from "yjs";
import type {
  BoardElement,
  BoardNodeDTO,
  ShapeElement,
} from "../../shared/boards.ts";
import { base64ToBytes, bytesToBase64 } from "../../shared/docs.ts";
import type { ServerMessage } from "../../shared/realtime.ts";
import { Db } from "../db/database.ts";
import { migrate } from "../db/migrations.ts";
import {
  TEMPLATE_VERSION_LIMITS,
  recordTemplateVersion,
} from "../boards/templateVersions.ts";
import { bootServer, type TestClient } from "./helpers.ts";

type Booted = Awaited<ReturnType<typeof bootServer>>;

const shape = (id: string, x: number, y: number, text = id): ShapeElement => ({
  id,
  type: "shape",
  z: 1,
  x,
  y,
  w: 160,
  h: 80,
  shape: "rect",
  text,
  color: "default",
  fill: "solid",
  size: "m",
});

async function until(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 4000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Délai dépassé");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("versions des modèles remises aux copies", () => {
  it("migration 42 : l’état actuel de chaque modèle est noté sous sa version", () => {
    const db = new Db(":memory:");
    migrate(db, 41);
    const now = "2026-12-01T10:00:00.000Z";
    const space = db.run(
      "INSERT INTO board_spaces (name, created_at, updated_at) VALUES ('Espace', ?, ?)",
      now,
      now,
    ).lastInsertRowid;
    const content = JSON.stringify([shape("a", 0, 0, "Titre")]);
    const template = db.run(
      "INSERT INTO board_nodes (space_id, path, kind, elements, element_count, created_at, updated_at) VALUES (?, 'Carte', 'template', ?, 1, ?, ?)",
      space,
      content,
      now,
      "2026-12-02T08:30:00.000Z",
    ).lastInsertRowid;
    db.run(
      "INSERT INTO board_nodes (space_id, path, kind, elements, element_count, created_at, updated_at) VALUES (?, 'Tableau', 'board', ?, 1, ?, ?)",
      space,
      content,
      now,
      now,
    );
    migrate(db);
    assert.equal(
      db.get<{ user_version: number }>("PRAGMA user_version")!.user_version,
      42,
    );
    const rows = db.all<{
      template_id: number;
      version: string;
      elements: Uint8Array;
    }>("SELECT template_id, version, elements FROM board_template_versions");
    assert.equal(rows.length, 1, "les modèles seulement");
    assert.equal(rows[0]!.template_id, template);
    assert.equal(rows[0]!.version, "2026-12-02T08:30:00.000Z");
    assert.equal(gunzipSync(rows[0]!.elements).toString("utf8"), content);
    migrate(db);
    assert.equal(
      db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM board_template_versions",
      )!.n,
      1,
      "rien de plus au démarrage suivant",
    );
    db.close();
  });

  it("garde une version une seule fois, et un nombre limité par modèle", () => {
    const db = new Db(":memory:");
    migrate(db);
    const now = "2026-12-01T10:00:00.000Z";
    const space = db.run(
      "INSERT INTO board_spaces (name, created_at, updated_at) VALUES ('Espace', ?, ?)",
      now,
      now,
    ).lastInsertRowid;
    const template = db.run(
      "INSERT INTO board_nodes (space_id, path, kind, created_at, updated_at) VALUES (?, 'Carte', 'template', ?, ?)",
      space,
      now,
      now,
    ).lastInsertRowid;
    recordTemplateVersion(db, template, "v1", [shape("a", 0, 0, "Premier")]);
    recordTemplateVersion(db, template, "v1", [
      shape("a", 0, 0, "Autre contenu"),
    ]);
    const first = db.get<{ elements: Uint8Array }>(
      "SELECT elements FROM board_template_versions WHERE version = 'v1'",
    )!;
    assert.match(
      gunzipSync(first.elements).toString("utf8"),
      /Premier/,
      "la première remise fait foi",
    );
    for (
      let index = 0;
      index < TEMPLATE_VERSION_LIMITS.perTemplate + 5;
      index++
    )
      recordTemplateVersion(db, template, `w${index}`, []);
    assert.equal(
      db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM board_template_versions WHERE template_id = ?",
        template,
      )!.n,
      TEMPLATE_VERSION_LIMITS.perTemplate,
    );
    assert.equal(
      db.get("SELECT 1 FROM board_template_versions WHERE version = 'v1'"),
      undefined,
      "les plus anciennes partent",
    );
    db.close();
  });

  describe("API", () => {
    let app: Booted;
    let bob: TestClient;
    let eve: TestClient;

    before(async () => {
      app = await bootServer();
      const admin = app.client();
      await admin.login("admin@admin.com", "admin1234");
      const roles = (await admin.get("/api/admin/roles")).body.roles as Array<{
        id: number;
        key: string;
        scope: string;
      }>;
      const member = roles.find(
        (role) => role.key === "member" && role.scope === "global",
      )!.id;
      for (const name of ["bob", "eve"])
        await admin.post("/api/admin/users", {
          email: `${name}@modeles.fr`,
          name,
          password: "motdepasse1",
          roleId: member,
        });
      bob = app.client();
      await bob.login("bob@modeles.fr", "motdepasse1");
      eve = app.client();
      await eve.login("eve@modeles.fr", "motdepasse1");
    });

    after(async () => {
      await app.running.close();
    });

    it("rend la version retenue par une copie, même après un changement du modèle", async () => {
      const spaceId = (
        await bob.post("/api/boards/spaces", { name: "Modèles" })
      ).body.space.id as number;
      const template = (
        await bob.post(`/api/boards/spaces/${spaceId}/nodes`, {
          path: "Carte",
          kind: "template",
          elements: [shape("a", 0, 0, "Titre")],
        })
      ).body.node as BoardNodeDTO;
      const base = (v: string) =>
        bob.get(
          `/api/boards/nodes/${template.id}/template-base?v=${encodeURIComponent(v)}`,
        );

      // Lire le modèle (pour en poser une copie) note le contenu remis sous sa version.
      const first = (await bob.get(`/api/boards/nodes/${template.id}`))
        .body as { node: BoardNodeDTO; elements: BoardElement[] };
      const v1 = first.node.updatedAt;
      const read = await base(v1);
      assert.equal(read.status, 200, JSON.stringify(read.body));
      assert.equal(read.body.exact, true);
      assert.deepEqual(read.body.elements, first.elements);

      // Le modèle change : l'ancienne version reste lisible telle quelle.
      await new Promise((resolve) => setTimeout(resolve, 5));
      await bob.request("PUT", `/api/boards/nodes/${template.id}/elements`, {
        elements: [
          shape("a", 0, 0, "Titre changé"),
          shape("b", 0, 120, "Ajout"),
        ],
      });
      const second = (await bob.get(`/api/boards/nodes/${template.id}`))
        .body as { node: BoardNodeDTO; elements: BoardElement[] };
      assert.notEqual(second.node.updatedAt, v1);
      assert.equal(
        ((await base(v1)).body.elements as ShapeElement[])[0]!.text,
        "Titre",
      );
      assert.equal(
        ((await base(second.node.updatedAt)).body.elements as BoardElement[])
          .length,
        2,
      );

      // Version inconnue, plus ancienne que tout : 404 ; un tableau ordinaire n'a pas de versions de modèle.
      assert.equal((await base("2000-01-01T00:00:00.000Z")).status, 404);
      const board = (
        await bob.post(`/api/boards/spaces/${spaceId}/nodes`, {
          path: "Tableau",
          elements: [shape("x", 0, 0)],
        })
      ).body.node as BoardNodeDTO;
      assert.equal(
        (
          await bob.get(
            `/api/boards/nodes/${board.id}/template-base?v=${encodeURIComponent(board.updatedAt)}`,
          )
        ).status,
        400,
      );
      assert.equal(
        (await bob.get(`/api/boards/nodes/${template.id}/template-base`))
          .status,
        400,
        "version obligatoire",
      );
      // Sans accès à l'espace : rien.
      assert.ok(
        [403, 404].includes(
          (
            await eve.get(
              `/api/boards/nodes/${template.id}/template-base?v=${encodeURIComponent(v1)}`,
            )
          ).status,
        ),
      );
    });

    it("enregistre d’abord l’édition en cours : la version dit exactement le contenu remis", async () => {
      const spaceId = (await bob.post("/api/boards/spaces", { name: "Direct" }))
        .body.space.id as number;
      const template = (
        await bob.post(`/api/boards/spaces/${spaceId}/nodes`, {
          path: "Fiche",
          kind: "template",
          elements: [shape("a", 0, 0, "Avant")],
        })
      ).body.node as BoardNodeDTO;

      const socket = await bob.connect();
      const doc = new Y.Doc();
      socket.ws.on("message", (raw) => {
        const message = JSON.parse(raw.toString()) as ServerMessage;
        if (
          (message.t === "board.sync" || message.t === "board.update") &&
          message.boardId === template.id
        )
          Y.applyUpdate(doc, base64ToBytes(message.update), "remote");
      });
      doc.on("update", (update: Uint8Array, origin: unknown) => {
        if (origin !== "remote")
          socket.send({
            t: "board.update",
            boardId: template.id,
            update: bytesToBase64(update),
          });
      });
      socket.send({
        t: "board.join",
        boardId: template.id,
        stateVector: bytesToBase64(Y.encodeStateVector(doc)),
      });
      await socket.waitFor((message) => message.t === "board.sync");
      const map = doc.getMap<BoardElement>("elements");
      await new Promise((resolve) => setTimeout(resolve, 5));
      map.set("b", shape("b", 0, 120, "En cours"));
      await until(
        () =>
          app.running.ctx.boardRooms.currentElements(template.id)?.length === 2,
      );

      const read = (await bob.get(`/api/boards/nodes/${template.id}`)).body as {
        node: BoardNodeDTO;
        elements: BoardElement[];
      };
      assert.equal(read.elements.length, 2);
      assert.notEqual(
        read.node.updatedAt,
        template.updatedAt,
        "l’édition en cours est enregistrée : nouvelle version",
      );
      const stored = app.running.ctx.db.get<{
        updated_at: string;
        element_count: number;
      }>(
        "SELECT updated_at, element_count FROM board_nodes WHERE id = ?",
        template.id,
      )!;
      assert.equal(stored.updated_at, read.node.updatedAt);
      assert.equal(stored.element_count, 2);
      const base = await bob.get(
        `/api/boards/nodes/${template.id}/template-base?v=${encodeURIComponent(read.node.updatedAt)}`,
      );
      assert.deepEqual(base.body, { elements: read.elements, exact: true });
      socket.ws.close();
    });

    it("se rabat sur l’historique du modèle pour une copie plus ancienne que ce registre", async () => {
      const spaceId = (await bob.post("/api/boards/spaces", { name: "Ancien" }))
        .body.space.id as number;
      const template = (
        await bob.post(`/api/boards/spaces/${spaceId}/nodes`, {
          path: "Vieux",
          kind: "template",
          elements: [shape("a", 0, 0, "Version d’origine")],
        })
      ).body.node as BoardNodeDTO;
      // Comme avant la 2.62.0 : rien de noté pour cette version.
      app.running.ctx.db.run(
        "DELETE FROM board_template_versions WHERE template_id = ?",
        template.id,
      );
      const base = await bob.get(
        `/api/boards/nodes/${template.id}/template-base?v=${encodeURIComponent(template.updatedAt)}`,
      );
      assert.equal(base.status, 200);
      assert.equal(base.body.exact, false);
      assert.equal(
        (base.body.elements as ShapeElement[])[0]!.text,
        "Version d’origine",
      );
    });
  });
});
