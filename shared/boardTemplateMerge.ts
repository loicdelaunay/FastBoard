import { boundsOf } from "./boardGeometry.ts";
import {
  elementGroup,
  elementText,
  newElementId,
  withGroup,
  type BoardElement,
  type BoardElementType,
  type ConnectorEnd,
} from "./boards.ts";

/**
 * Fusion à trois d'une copie de modèle (tableaux blancs) : reprendre les changements du modèle sans perdre ceux faits à
 * la main sur la copie.
 *
 * - **base** : le modèle à la version d'où vient la copie (`tpl.v`) ;
 * - **modèle** : sa dernière version ;
 * - **copie** : les éléments posés sur le tableau, peut-être retouchés.
 *
 * Chaque élément (repéré par sa clé dans le modèle, `tpl.key`) se compare aspect par aspect : position, dimensions,
 * texte, couleur, chaque réglage du style… Ce que seul le modèle a changé est repris, ce que seule la copie a changé est
 * gardé ; quand les deux ont changé le même aspect autrement, c'est un conflit, que la personne tranche. Un élément
 * ajouté au modèle arrive, un élément retiré du modèle part (s'il n'a pas été retouché sur la copie), un élément retiré
 * de la copie le reste (si le modèle ne l'a pas changé). Sans base connue, toute différence est un conflit.
 */

export type MergeSide = "template" | "instance";

/**
 * - `changed` : le modèle et la copie ont changé le même aspect, chacun à sa façon ;
 * - `removed-in-instance` : l'élément n'est plus sur la copie, mais le modèle l'a changé (ou la base est inconnue) ;
 * - `removed-in-template` : l'élément n'est plus dans le modèle, mais la copie l'a retouché (ou la base est inconnue).
 */
export type MergeConflictKind =
  "changed" | "removed-in-instance" | "removed-in-template";

/** Aspects à part : la position (`xy`), les dimensions (`wh`), l'élément entier (`*`, quand il a changé de genre). */
export const MERGE_ASPECTS = {
  position: "xy",
  size: "wh",
  whole: "*",
  presence: "@",
} as const;

export interface MergeConflict {
  /** Identifiant du choix : `clé|aspect`. */
  id: string;
  key: string;
  /** Aspect : `xy`, `wh`, `*`, `@` (présence), un champ (`text`, `color`…) ou un réglage du style (`look.fill`…). */
  aspect: string;
  kind: MergeConflictKind;
  /** La version d'où vient la copie est connue : on sait qui a changé quoi. */
  baseKnown: boolean;
  type: BoardElementType;
  /** Texte de l'élément, pour le reconnaître. */
  label: string;
  /** Valeur dans le modèle et dans la copie (`undefined` : absente), en coordonnées du modèle. */
  template: unknown;
  instance: unknown;
}

export interface MergeSummary {
  /** Aspects repris du modèle sans hésitation. */
  fromTemplate: number;
  /** Aspects retouchés sur la copie, gardés. */
  keptFromInstance: number;
  added: number;
  removed: number;
}

export interface MergeLink {
  templateId: number;
  version: string;
  inst: string;
}

export interface TemplateMergePlan {
  conflicts: MergeConflict[];
  summary: MergeSummary;
  /** Décalage de la copie par rapport à la version d'où elle vient (ou au modèle, sans base). */
  offset: { x: number; y: number };
  /**
   * Éléments de la copie après la fusion (sur le tableau, identifiants gardés) et ceux à retirer. Un conflit sans choix
   * garde la version de la copie.
   */
  build(
    choices: ReadonlyMap<string, MergeSide>,
    link: MergeLink,
  ): { elements: BoardElement[]; removed: string[] };
}

// --- Normalisation ----------------------------------------------------------------------------------------------------

const round = (value: number): number => Math.round(value * 10) / 10;

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, canonical(record[key])]),
    );
  }
  return typeof value === "number" ? round(value) : value;
}

const canon = (value: unknown): string | undefined =>
  value === undefined ? undefined : JSON.stringify(canonical(value));

/** Champs qui ne se fusionnent pas : ils disent comment l'élément vit sur ce tableau (empilement, verrou, groupe, votes). */
const LOCAL_FIELDS = new Set(["id", "z", "tpl", "locked", "group", "votes"]);

interface Normalized {
  type: BoardElementType;
  /** Valeurs par aspect, en coordonnées du modèle, les liens vers d'autres éléments donnés par leur clé. */
  aspects: Map<string, unknown>;
  canon: Map<string, string>;
  /** Empreinte de l'élément entier. */
  whole: string;
}

type Point = { x: number; y: number };
const ORIGIN: Point = { x: 0, y: 0 };

/** L'élément en coordonnées du modèle (décalage `offset` retiré), ses liens vers d'autres éléments par leur clé. */
function toTemplateSpace(
  element: BoardElement,
  offset: Point,
  keyOf: (id: string) => string,
): BoardElement {
  const ref = (id: string | null): string | null => (id ? keyOf(id) : null);
  if (element.type === "connector") {
    const end = (side: ConnectorEnd): ConnectorEnd => ({
      ...side,
      id: ref(side.id),
      x: side.x - offset.x,
      y: side.y - offset.y,
    });
    return {
      ...element,
      from: end(element.from),
      to: end(element.to),
      ...(element.waypoints
        ? {
            waypoints: element.waypoints.map((point) => ({
              x: point.x - offset.x,
              y: point.y - offset.y,
            })),
          }
        : {}),
    };
  }
  const moved = {
    ...element,
    x: element.x - offset.x,
    y: element.y - offset.y,
  };
  if (moved.type === "mind") return { ...moved, parent: ref(moved.parent) };
  if (moved.type === "chart") return { ...moved, source: ref(moved.source) };
  return moved;
}

function normalize(element: BoardElement): Normalized {
  const aspects = new Map<string, unknown>();
  for (const [field, value] of Object.entries(element)) {
    if (LOCAL_FIELDS.has(field) || value === undefined) continue;
    if (
      element.type !== "connector" &&
      (field === "x" || field === "y" || field === "w" || field === "h")
    )
      continue;
    if ((field === "look" || field === "format") && value && typeof value === "object") {
      // Chaque réglage du style à part : le modèle peut changer le fond, la copie la taille du texte.
      for (const [setting, detail] of Object.entries(
        value as Record<string, unknown>,
      ))
        if (detail !== undefined) aspects.set(`${field}.${setting}`, detail);
      continue;
    }
    aspects.set(field, value);
  }
  if (element.type !== "connector") {
    aspects.set(MERGE_ASPECTS.position, [element.x, element.y]);
    aspects.set(MERGE_ASPECTS.size, [element.w, element.h]);
  }
  const canons = new Map(
    [...aspects].map(([aspect, value]) => [
      aspect,
      canon(comparable(element, aspect, value))!,
    ]),
  );
  const whole = JSON.stringify(
    [...canons].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return { type: element.type, aspects, canon: canons, whole };
}

/**
 * Ce qui se compare d'un aspect : l'extrémité d'un lien accrochée à un élément suit cet élément, et les coordonnées
 * qu'elle garde (celles d'avant l'accroche, ou d'un ancien emplacement) ne comptent pas.
 */
function comparable(
  element: BoardElement,
  aspect: string,
  value: unknown,
): unknown {
  if (element.type !== "connector" || (aspect !== "from" && aspect !== "to"))
    return value;
  const end = value as ConnectorEnd;
  return end.id ? { ...end, x: 0, y: 0 } : end;
}

/** L'élément (en coordonnées du modèle) refait à partir de ses aspects. */
function fromAspects(
  aspects: ReadonlyMap<string, unknown>,
): Record<string, unknown> {
  const element: Record<string, unknown> = {};
  const look: Record<string, unknown> = {};
  const format: Record<string, unknown> = {};
  for (const [aspect, value] of aspects) {
    if (value === undefined) continue;
    if (aspect === MERGE_ASPECTS.position)
      [element.x, element.y] = value as [number, number];
    else if (aspect === MERGE_ASPECTS.size)
      [element.w, element.h] = value as [number, number];
    else if (aspect.startsWith("look.")) look[aspect.slice(5)] = value;
    else if (aspect.startsWith("format.")) format[aspect.slice(7)] = value;
    else element[aspect] = value;
  }
  if (Object.keys(look).length) element.look = look;
  if (Object.keys(format).length) element.format = format;
  return element;
}

// --- Décalage de la copie ---------------------------------------------------------------------------------------------

/**
 * Décalage de la copie par rapport au modèle (`reference` : la base, sinon le modèle) : le plus fréquent entre les
 * éléments qui se correspondent, pour qu'un élément déplacé à la main ne fausse pas le calcul ; à défaut, l'écart entre
 * les cadres.
 */
function offsetOf(
  instance: readonly BoardElement[],
  reference: ReadonlyMap<string, BoardElement>,
  keyOf: (element: BoardElement) => string,
): Point {
  const votes = new Map<string, { point: Point; count: number }>();
  const vote = (x: number, y: number, weight: number) => {
    const id = `${round(x)},${round(y)}`;
    const entry = votes.get(id) ?? { point: { x, y }, count: 0 };
    entry.count += weight;
    votes.set(id, entry);
  };
  for (const element of instance) {
    const original = reference.get(keyOf(element));
    if (!original || original.type !== element.type) continue;
    if (element.type === "connector" && original.type === "connector") {
      // Seules les extrémités libres disent où est le lien ; une extrémité accrochée suit son élément.
      for (const side of ["from", "to"] as const)
        if (!element[side].id && !original[side].id)
          vote(
            element[side].x - original[side].x,
            element[side].y - original[side].y,
            0.5,
          );
    } else if (element.type !== "connector" && original.type !== "connector") {
      vote(element.x - original.x, element.y - original.y, 1);
    }
  }
  const frame = (elements: readonly BoardElement[]) =>
    elements.length
      ? boundsOf(
          elements,
          new Map(elements.map((element) => [element.id, element])),
        )
      : null;
  const mine = frame(instance);
  const theirs = frame([...reference.values()]);
  const framed =
    mine && theirs ? { x: mine.x - theirs.x, y: mine.y - theirs.y } : ORIGIN;
  const top = Math.max(0, ...[...votes.values()].map((entry) => entry.count));
  // À égalité (deux éléments, dont un déplacé à la main), le plus proche de l'écart entre les cadres.
  const best = [...votes.values()]
    .filter((entry) => entry.count === top)
    .sort(
      (a, b) =>
        Math.hypot(a.point.x - framed.x, a.point.y - framed.y) -
        Math.hypot(b.point.x - framed.x, b.point.y - framed.y),
    )[0];
  return best ? best.point : framed;
}

// --- Fusion -----------------------------------------------------------------------------------------------------------

type Decision =
  | { kind: "value"; value: unknown; from: MergeSide }
  | { kind: "conflict"; id: string; template: unknown; instance: unknown };

interface Entry {
  key: string;
  base?: Normalized;
  template?: Normalized;
  instance?: Normalized;
  original?: BoardElement;
  templateElement?: BoardElement;
  /** Présence : décidée, ou un conflit. */
  presence:
    | { kind: "present" | "absent" }
    | { kind: "conflict"; id: string; ifTemplate: "present" | "absent" };
  /** Élément pris entier (changement de genre) : décidé, ou un conflit. */
  whole?: { kind: "value"; from: MergeSide } | { kind: "conflict"; id: string };
  aspects: Map<string, Decision>;
}

export function planTemplateMerge(input: {
  /** Le modèle à la version d'où vient la copie (`null` : inconnue). */
  base: readonly BoardElement[] | null;
  template: readonly BoardElement[];
  /** Les éléments de la copie sur le tableau. */
  instance: readonly BoardElement[];
}): TemplateMergePlan {
  const baseKnown = input.base !== null;
  const instanceKey = (element: BoardElement): string =>
    element.tpl?.key ?? element.id;
  const keyById = new Map(
    input.instance.map((element) => [element.id, instanceKey(element)]),
  );
  const baseByKey = new Map(
    (input.base ?? []).map((element) => [element.id, element]),
  );
  const templateByKey = new Map(
    input.template.map((element) => [element.id, element]),
  );
  const offset = offsetOf(
    input.instance,
    baseKnown ? baseByKey : templateByKey,
    instanceKey,
  );
  // Le modèle déplacé d'un bloc sur sa propre page n'est pas un changement : ses éléments se comparent à la base une fois
  // ce décalage retiré (seuls ceux qui ont bougé par rapport aux autres ont changé de position).
  const shift = baseKnown
    ? offsetOf(input.template, baseByKey, (element) => element.id)
    : ORIGIN;
  const same = (id: string): string => id;
  const instanceByKey = new Map(
    input.instance.map((element) => [instanceKey(element), element]),
  );

  const conflicts: MergeConflict[] = [];
  const summary: MergeSummary = {
    fromTemplate: 0,
    keptFromInstance: 0,
    added: 0,
    removed: 0,
  };
  const entries: Entry[] = [];
  const keys = [
    ...new Set([
      ...templateByKey.keys(),
      ...instanceByKey.keys(),
      ...baseByKey.keys(),
    ]),
  ];

  for (const key of keys) {
    const original = instanceByKey.get(key);
    const templateElement = templateByKey.get(key);
    const baseElement = baseByKey.get(key);
    const entry: Entry = {
      key,
      original,
      templateElement,
      base: baseElement ? normalize(baseElement) : undefined,
      template: templateElement
        ? normalize(toTemplateSpace(templateElement, shift, same))
        : undefined,
      instance: original
        ? normalize(
            toTemplateSpace(
              original,
              offset,
              (id) => keyById.get(id) ?? `outside:${id}`,
            ),
          )
        : undefined,
      presence: { kind: "present" },
      aspects: new Map(),
    };
    const describe = (
      kind: MergeConflictKind,
      aspect: string,
      template: unknown,
      instance: unknown,
    ): string => {
      const shown = original ?? templateElement!;
      const id = `${key}|${aspect}`;
      conflicts.push({
        id,
        key,
        aspect,
        kind,
        baseKnown: baseKnown && !!entry.base,
        type: shown.type,
        label: elementText(shown).trim().slice(0, 80),
        template,
        instance,
      });
      return id;
    };

    if (!entry.template && !entry.instance) continue;
    if (entry.template && !entry.instance) {
      // Absent de la copie : retiré à la main (et le modèle l'a peut-être changé depuis), ou ajouté au modèle.
      if (entry.base) {
        entry.presence =
          entry.template.whole === entry.base.whole
            ? { kind: "absent" }
            : {
                kind: "conflict",
                id: describe(
                  "removed-in-instance",
                  MERGE_ASPECTS.presence,
                  templateElement,
                  undefined,
                ),
                ifTemplate: "present",
              };
      } else if (baseKnown) {
        entry.presence = { kind: "present" };
        summary.added++;
      } else {
        entry.presence = {
          kind: "conflict",
          id: describe(
            "removed-in-instance",
            MERGE_ASPECTS.presence,
            templateElement,
            undefined,
          ),
          ifTemplate: "present",
        };
      }
      entry.whole = { kind: "value", from: "template" };
      entries.push(entry);
      continue;
    }
    if (!entry.template && entry.instance) {
      // Retiré du modèle : il part aussi de la copie, sauf si on l'y a retouché.
      if (entry.base) {
        if (entry.instance.whole === entry.base.whole) {
          entry.presence = { kind: "absent" };
          summary.removed++;
        } else {
          entry.presence = {
            kind: "conflict",
            id: describe(
              "removed-in-template",
              MERGE_ASPECTS.presence,
              undefined,
              original,
            ),
            ifTemplate: "absent",
          };
        }
      } else if (!baseKnown) {
        entry.presence = {
          kind: "conflict",
          id: describe(
            "removed-in-template",
            MERGE_ASPECTS.presence,
            undefined,
            original,
          ),
          ifTemplate: "absent",
        };
      }
      entry.whole = { kind: "value", from: "instance" };
      entries.push(entry);
      continue;
    }

    // Dans le modèle et sur la copie.
    const template = entry.template!;
    const instance = entry.instance!;
    const base = entry.base;
    if (
      template.type !== instance.type ||
      (base && base.type !== template.type)
    ) {
      // Changé de genre : l'élément se prend entier.
      if (
        template.whole === instance.whole ||
        (base && template.whole === base.whole)
      )
        entry.whole = { kind: "value", from: "instance" };
      else if (base && instance.whole === base.whole) {
        entry.whole = { kind: "value", from: "template" };
        summary.fromTemplate++;
      } else
        entry.whole = {
          kind: "conflict",
          id: describe(
            "changed",
            MERGE_ASPECTS.whole,
            templateElement,
            original,
          ),
        };
      entries.push(entry);
      continue;
    }
    for (const aspect of new Set([
      ...template.aspects.keys(),
      ...instance.aspects.keys(),
      ...(base?.aspects.keys() ?? []),
    ])) {
      const inTemplate = template.canon.get(aspect);
      const inInstance = instance.canon.get(aspect);
      const inBase = base?.canon.get(aspect);
      if (inTemplate === inInstance)
        entry.aspects.set(aspect, {
          kind: "value",
          value: instance.aspects.get(aspect),
          from: "instance",
        });
      else if (base && inTemplate === inBase) {
        entry.aspects.set(aspect, {
          kind: "value",
          value: instance.aspects.get(aspect),
          from: "instance",
        });
        summary.keptFromInstance++;
      } else if (base && inInstance === inBase) {
        entry.aspects.set(aspect, {
          kind: "value",
          value: template.aspects.get(aspect),
          from: "template",
        });
        summary.fromTemplate++;
      } else {
        const id = describe(
          "changed",
          aspect,
          template.aspects.get(aspect),
          instance.aspects.get(aspect),
        );
        entry.aspects.set(aspect, {
          kind: "conflict",
          id,
          template: template.aspects.get(aspect),
          instance: instance.aspects.get(aspect),
        });
      }
    }
    entries.push(entry);
  }

  const build = (
    choices: ReadonlyMap<string, MergeSide>,
    link: MergeLink,
  ): { elements: BoardElement[]; removed: string[] } => {
    const pick = (id: string): MergeSide => choices.get(id) ?? "instance";
    // 1. Ce qui reste, et l'élément de chacun en coordonnées du modèle.
    const kept: Array<{ entry: Entry; local: Record<string, unknown> }> = [];
    const removed: string[] = [];
    for (const entry of entries) {
      const presence =
        entry.presence.kind === "conflict"
          ? pick(entry.presence.id) === "template"
            ? entry.presence.ifTemplate
            : entry.presence.ifTemplate === "present"
              ? "absent"
              : "present"
          : entry.presence.kind;
      if (presence === "absent") {
        if (entry.original) removed.push(entry.original.id);
        continue;
      }
      let local: Record<string, unknown>;
      const whole = entry.whole
        ? entry.whole.kind === "conflict"
          ? pick(entry.whole.id)
          : entry.whole.from
        : null;
      if (whole === "template" || (whole === null && !entry.instance))
        local = fromAspects(entry.template!.aspects);
      else if (whole === "instance" || !entry.template)
        local = fromAspects(entry.instance!.aspects);
      else {
        const aspects = new Map<string, unknown>();
        for (const [aspect, decision] of entry.aspects)
          aspects.set(
            aspect,
            decision.kind === "value"
              ? decision.value
              : pick(decision.id) === "template"
                ? decision.template
                : decision.instance,
          );
        local = fromAspects(aspects);
      }
      kept.push({ entry, local });
    }

    // 2. Identifiants sur le tableau : ceux de la copie, de nouveaux pour les éléments qui arrivent.
    const idOfKey = new Map(
      kept.map(({ entry }) => [
        entry.key,
        entry.original?.id ?? newElementId(),
      ]),
    );
    const toBoard = (ref: unknown): string | null => {
      if (typeof ref !== "string" || !ref) return null;
      if (ref.startsWith("outside:")) return ref.slice("outside:".length);
      return idOfKey.get(ref) ?? null;
    };

    // 3. Empilement et groupes des éléments qui arrivent : à leur place dans le modèle, dans les groupes de la copie.
    const existing = kept
      .filter(({ entry }) => entry.original)
      .map(({ entry }) => entry.original!);
    const groups = new Set(
      input.instance.map((element) => elementGroup(element)),
    );
    const wholeGroup = groups.size === 1 ? [...groups][0]! : null;
    const groupOfTemplate = new Map<string, string>();
    for (const { entry } of kept) {
      const group = entry.templateElement
        ? elementGroup(entry.templateElement)
        : null;
      const mine = entry.original ? elementGroup(entry.original) : null;
      if (group && mine && !groupOfTemplate.has(group))
        groupOfTemplate.set(group, mine);
    }
    const zOf = new Map<string, number>();
    const byTemplateZ = [...input.template].sort((a, b) => a.z - b.z);
    const lowest = existing.length
      ? Math.min(...existing.map((element) => element.z))
      : 0;
    let anchor: number | null = null;
    let step = 0;
    let before = 0;
    for (const element of byTemplateZ) {
      const placed = instanceByKey.get(element.id);
      if (placed && idOfKey.has(element.id)) {
        anchor = placed.z;
        step = 0;
      } else if (idOfKey.has(element.id) && !placed) {
        if (anchor === null) zOf.set(element.id, lowest - 1 + 0.01 * ++before);
        else zOf.set(element.id, anchor + 0.01 * ++step);
      }
    }

    // 4. Les éléments sur le tableau.
    const elements = kept.map(({ entry, local }): BoardElement => {
      const id = idOfKey.get(entry.key)!;
      const tpl = {
        id: link.templateId,
        inst: link.inst,
        key: entry.key,
        v: link.version,
      };
      const source = entry.original;
      const element: Record<string, unknown> = {
        ...local,
        id,
        tpl,
        z: source?.z ?? zOf.get(entry.key) ?? lowest,
      };
      if (source?.locked ?? entry.templateElement?.locked)
        element.locked = true;
      if (element.type === "sticky")
        element.votes = source?.type === "sticky" ? source.votes : [];
      if (element.type === "connector") {
        const end = (side: ConnectorEnd): ConnectorEnd => {
          const target = side.id ? toBoard(side.id) : null;
          return {
            ...side,
            id: target,
            side: side.id && !target ? null : side.side,
            x: side.x + offset.x,
            y: side.y + offset.y,
          };
        };
        element.from = end(element.from as ConnectorEnd);
        element.to = end(element.to as ConnectorEnd);
        if (Array.isArray(element.waypoints))
          element.waypoints = (element.waypoints as Point[]).map((point) => ({
            x: point.x + offset.x,
            y: point.y + offset.y,
          }));
      } else {
        element.x = (element.x as number) + offset.x;
        element.y = (element.y as number) + offset.y;
        if (element.type === "mind") element.parent = toBoard(element.parent);
        if (element.type === "chart") element.source = toBoard(element.source);
      }
      const templateGroup = entry.templateElement
        ? elementGroup(entry.templateElement)
        : null;
      let group: string | null;
      if (source) group = elementGroup(source);
      else if (wholeGroup) group = wholeGroup;
      else if (templateGroup) {
        if (!groupOfTemplate.has(templateGroup))
          groupOfTemplate.set(templateGroup, newElementId());
        group = groupOfTemplate.get(templateGroup)!;
      } else group = null;
      return withGroup(element as unknown as BoardElement, group);
    });
    return { elements, removed };
  };

  return { conflicts, summary, offset, build };
}
