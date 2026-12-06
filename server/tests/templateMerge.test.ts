import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  planTemplateMerge,
  type MergeSide,
} from "../../shared/boardTemplateMerge.ts";
import {
  shiftConnector,
  type BoardElement,
  type ConnectorElement,
  type ShapeElement,
} from "../../shared/boards.ts";

const shape = (
  id: string,
  x: number,
  y: number,
  text = id,
  extra: Partial<ShapeElement> = {},
): ShapeElement => ({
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
  ...extra,
});
const link = (id: string, from: string, to: string): ConnectorElement => ({
  id,
  type: "connector",
  z: 5,
  from: { id: from, side: null, x: 0, y: 0 },
  to: { id: to, side: null, x: 0, y: 0 },
  label: "",
  route: "elbow",
  dashed: false,
  arrowStart: false,
  arrowEnd: true,
  color: "default",
});

const LINK = { templateId: 7, version: "v2", inst: "copie" };

/** Copie posée en (dx, dy) : identifiants `c-…`, liée au modèle 7 en version v1 (comme `instantiate`). */
function copyOf(
  template: readonly BoardElement[],
  dx: number,
  dy: number,
): BoardElement[] {
  const id = (key: string) => `c-${key}`;
  return template.map((element, index): BoardElement => {
    const tpl = { id: 7, inst: "copie", key: element.id, v: "v1" };
    if (element.type === "connector") {
      const end = (side: ConnectorElement["from"]) => ({
        ...side,
        id: side.id ? id(side.id) : null,
        x: side.x + dx,
        y: side.y + dy,
      });
      return {
        ...element,
        id: id(element.id),
        z: 10 + index,
        from: end(element.from),
        to: end(element.to),
        tpl,
      };
    }
    return {
      ...element,
      id: id(element.id),
      z: 10 + index,
      x: element.x + dx,
      y: element.y + dy,
      tpl,
    };
  });
}

const byKey = (elements: readonly BoardElement[]) =>
  new Map(elements.map((element) => [element.tpl!.key, element]));
const edit = <T extends BoardElement>(
  elements: BoardElement[],
  key: string,
  patch: Partial<T>,
): BoardElement[] =>
  elements.map((element) =>
    element.tpl?.key === key || element.id === key
      ? ({ ...element, ...patch } as BoardElement)
      : element,
  );

describe("fusion des copies de modèle", () => {
  const base: BoardElement[] = [
    shape("a", 0, 0, "Titre"),
    shape("b", 0, 120, "Corps"),
    link("l", "a", "b"),
  ];

  it("reprend ce que seul le modèle a changé, garde ce que seule la copie a changé", () => {
    const template = edit(structuredClone(base), "a", { color: "blue" });
    let instance = copyOf(base, 500, 300);
    instance = edit(instance, "a", { x: 540, y: 290 });
    instance = edit(instance, "b", { text: "Corps retouché" });
    const plan = planTemplateMerge({ base, template, instance });
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(plan.offset, { x: 500, y: 300 });
    assert.equal(plan.summary.fromTemplate, 1);
    assert.equal(
      plan.summary.keptFromInstance,
      2,
      "la position de A et le texte de B",
    );
    const { elements, removed } = plan.build(new Map(), LINK);
    assert.deepEqual(removed, []);
    const result = byKey(elements);
    const a = result.get("a") as ShapeElement;
    assert.equal(a.id, "c-a", "identifiants gardés");
    assert.equal(a.color, "blue", "couleur reprise du modèle");
    assert.deepEqual([a.x, a.y], [540, 290], "déplacement à la main gardé");
    assert.equal((result.get("b") as ShapeElement).text, "Corps retouché");
    assert.ok(
      elements.every(
        (element) =>
          element.tpl?.v === "v2" &&
          element.tpl.inst === "copie" &&
          element.tpl.id === 7,
      ),
      "la copie passe à la nouvelle version",
    );
    assert.equal((result.get("l") as ConnectorElement).from.id, "c-a");
  });

  it("les coordonnées gardées par une extrémité de lien accrochée ne comptent pas", () => {
    // Le lien suit ses formes : les x/y de ses extrémités accrochées ne servent pas et peuvent être n'importe quoi.
    const template = base.map((element) =>
      element.type === "connector"
        ? {
            ...element,
            from: { ...element.from, x: 33, y: 44, side: "bottom" as const },
          }
        : element,
    );
    const instance = copyOf(base, 500, 300).map((element) =>
      element.type === "connector"
        ? {
            ...element,
            from: { ...element.from, x: -7, y: 12 },
            to: { ...element.to, x: 0, y: 0 },
          }
        : element,
    );
    const plan = planTemplateMerge({ base, template, instance });
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(plan.offset, { x: 500, y: 300 });
    assert.equal(plan.summary.keptFromInstance, 0, "aucune retouche");
    assert.equal(plan.summary.fromTemplate, 1, "le côté choisi dans le modèle");
    const merged = byKey(plan.build(new Map(), LINK).elements);
    const connector = merged.get("l") as ConnectorElement;
    assert.equal(connector.from.side, "bottom");
    assert.equal(connector.from.id, "c-a");
  });

  it("demande quand le modèle et la copie ont changé le même aspect", () => {
    const template = edit(structuredClone(base), "a", {
      text: "Titre du modèle",
    });
    const instance = edit(copyOf(base, 0, 0), "a", {
      text: "Titre de la copie",
    });
    const plan = planTemplateMerge({ base, template, instance });
    assert.equal(plan.conflicts.length, 1);
    const [conflict] = plan.conflicts;
    assert.deepEqual(
      { ...conflict, label: conflict!.label },
      {
        id: "a|text",
        key: "a",
        aspect: "text",
        kind: "changed",
        baseKnown: true,
        type: "shape",
        label: "Titre de la copie",
        template: "Titre du modèle",
        instance: "Titre de la copie",
      },
    );
    const pick = (side: MergeSide) =>
      (
        byKey(plan.build(new Map([[conflict!.id, side]]), LINK).elements).get(
          "a",
        ) as ShapeElement
      ).text;
    assert.equal(pick("template"), "Titre du modèle");
    assert.equal(pick("instance"), "Titre de la copie");
    assert.equal(
      (byKey(plan.build(new Map(), LINK).elements).get("a") as ShapeElement)
        .text,
      "Titre de la copie",
      "sans choix : la copie",
    );
  });

  it("fusionne chaque réglage du style à part", () => {
    const styled = [
      shape("a", 0, 0, "A", { look: { fill: "#ffffff", fontSize: 14 } }),
    ];
    const template = [
      shape("a", 0, 0, "A", { look: { fill: "#ff0000", fontSize: 14 } }),
    ];
    const instance = edit(copyOf(styled, 0, 0), "a", {
      look: { fill: "#ffffff", fontSize: 22 },
    });
    const plan = planTemplateMerge({ base: styled, template, instance });
    assert.deepEqual(plan.conflicts, []);
    assert.deepEqual(
      (plan.build(new Map(), LINK).elements[0] as ShapeElement).look,
      { fill: "#ff0000", fontSize: 22 },
    );
  });

  it("ajoute ce que le modèle ajoute, à sa place, et retire ce qu’il retire", () => {
    const template: BoardElement[] = [
      shape("a", 0, 0, "Titre"),
      link("l", "a", "c"),
      shape("c", 300, 0, "Nouveau", { z: 2 }),
    ];
    const instance = copyOf(base, 1000, 0);
    const plan = planTemplateMerge({ base, template, instance });
    assert.deepEqual(plan.conflicts, []);
    assert.equal(plan.summary.added, 1);
    assert.equal(plan.summary.removed, 1);
    const { elements, removed } = plan.build(new Map(), LINK);
    assert.deepEqual(
      removed,
      ["c-b"],
      "B, intact sur la copie, part avec le modèle",
    );
    const result = byKey(elements);
    const added = result.get("c") as ShapeElement;
    assert.ok(
      added.id !== "c" && !added.id.startsWith("c-"),
      "nouvel identifiant",
    );
    assert.deepEqual(
      [added.x, added.y],
      [1300, 0],
      "au même endroit par rapport aux autres",
    );
    assert.equal(
      (result.get("l") as ConnectorElement).to.id,
      added.id,
      "le lien suit le nouvel élément",
    );
    assert.ok(
      added.z > (result.get("a") as ShapeElement).z,
      "empilé comme dans le modèle",
    );
  });

  it("un élément retouché sur la copie mais retiré du modèle, ou retiré de la copie mais changé dans le modèle : on choisit", () => {
    const template: BoardElement[] = [
      shape("a", 0, 0, "Titre", { color: "green" }),
      { ...link("l", "a", "b"), label: "Suite" },
    ];
    // B retiré du modèle mais retouché sur la copie ; A (et son lien) retirés de la copie, mais changés dans le modèle.
    const instance = edit(copyOf(base, 0, 0), "b", {
      text: "Gardez-moi",
    }).filter((element) => element.tpl!.key === "b");
    const plan = planTemplateMerge({ base, template, instance });
    const kinds = Object.fromEntries(
      plan.conflicts.map((conflict) => [conflict.key, conflict.kind]),
    );
    assert.deepEqual(kinds, {
      a: "removed-in-instance",
      b: "removed-in-template",
      l: "removed-in-instance",
    });

    const keep = plan.build(new Map(), LINK);
    assert.deepEqual(keep.removed, [], "sans choix : la copie telle quelle");
    assert.deepEqual([...byKey(keep.elements).keys()], ["b"]);

    const follow = plan.build(
      new Map(
        plan.conflicts.map((conflict) => [conflict.id, "template" as const]),
      ),
      LINK,
    );
    assert.deepEqual(follow.removed, ["c-b"]);
    const result = byKey(follow.elements);
    assert.equal(
      (result.get("a") as ShapeElement).color,
      "green",
      "A revient, à jour",
    );
    assert.equal(
      (result.get("l") as ConnectorElement).from.id,
      result.get("a")!.id,
      "le lien revient, accroché à A",
    );
    assert.equal(
      (result.get("l") as ConnectorElement).to.id,
      null,
      "B parti : le lien s’en décroche",
    );
  });

  it("un élément retiré de la copie et inchangé dans le modèle le reste", () => {
    const template = edit(structuredClone(base), "b", { color: "red" });
    const instance = copyOf(base, 0, 0).filter(
      (element) => element.tpl!.key !== "a",
    );
    const plan = planTemplateMerge({ base, template, instance });
    assert.deepEqual(plan.conflicts, []);
    const result = byKey(plan.build(new Map(), LINK).elements);
    assert.ok(!result.has("a"));
    assert.equal((result.get("b") as ShapeElement).color, "red");
  });

  it("le modèle déplacé d’un bloc sur sa page ne déplace pas la copie", () => {
    const three: BoardElement[] = [
      shape("a", 0, 0),
      shape("b", 0, 120),
      shape("c", 200, 0),
      link("l", "a", "b"),
    ];
    const shifted = three.map((element) =>
      element.type === "connector"
        ? { ...element, ...shiftConnector(element, 400, -50) }
        : { ...element, x: element.x + 400, y: element.y - 50 },
    );
    const template = edit(shifted, "b", { x: 430 });
    const plan = planTemplateMerge({
      base: three,
      template,
      instance: copyOf(three, 200, 200),
    });
    assert.deepEqual(plan.conflicts, []);
    assert.equal(
      plan.summary.fromTemplate,
      1,
      "seul B a bougé par rapport aux autres",
    );
    const result = byKey(plan.build(new Map(), LINK).elements);
    assert.deepEqual(
      [
        (result.get("a") as ShapeElement).x,
        (result.get("a") as ShapeElement).y,
      ],
      [200, 200],
    );
    assert.deepEqual(
      [
        (result.get("b") as ShapeElement).x,
        (result.get("b") as ShapeElement).y,
      ],
      [230, 320],
    );
  });

  it("sans la version d’origine, toute différence se choisit", () => {
    const template: BoardElement[] = [
      edit([shape("a", 0, 0, "Titre")], "a", { color: "blue" })[0]!,
      shape("b", 0, 120, "Corps"),
      shape("n", 0, 240, "Neuf"),
    ];
    const instance = edit(copyOf(base, 50, 50), "b", {
      text: "Corps retouché",
    });
    const plan = planTemplateMerge({ base: null, template, instance });
    const ids = plan.conflicts.map((conflict) => conflict.id).sort();
    assert.deepEqual(ids, ["a|color", "b|text", "l|@", "n|@"]);
    assert.ok(plan.conflicts.every((conflict) => !conflict.baseKnown));
    const all = (side: MergeSide) =>
      plan.build(new Map(ids.map((id) => [id, side])), LINK);
    const fromTemplate = all("template");
    assert.deepEqual(fromTemplate.removed, ["c-l"]);
    assert.equal(
      (byKey(fromTemplate.elements).get("a") as ShapeElement).color,
      "blue",
    );
    assert.deepEqual(
      [
        (byKey(fromTemplate.elements).get("n") as ShapeElement).x,
        (byKey(fromTemplate.elements).get("n") as ShapeElement).y,
      ],
      [50, 290],
    );
    const fromInstance = all("instance");
    assert.deepEqual(fromInstance.removed, []);
    assert.ok(!byKey(fromInstance.elements).has("n"));
    assert.equal(
      (byKey(fromInstance.elements).get("b") as ShapeElement).text,
      "Corps retouché",
    );
  });

  it("garde les groupes, le verrou et les votes de la copie ; un ajout entre dans la copie groupée d’un bloc", () => {
    const grouped = copyOf(base, 0, 0).map((element) => ({
      ...element,
      group: "g-copie",
    }));
    const instance = edit(grouped, "a", { locked: true });
    const template: BoardElement[] = [
      ...structuredClone(base),
      shape("c", 0, 240, "Ajout"),
    ];
    const plan = planTemplateMerge({ base, template, instance });
    const result = byKey(plan.build(new Map(), LINK).elements);
    assert.equal(result.get("a")!.locked, true);
    assert.ok(
      [...result.values()].every((element) => element.group === "g-copie"),
    );
  });
});
