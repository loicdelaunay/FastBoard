<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import { BOARD_PALETTE } from "@shared/boardPreview";
import {
  MERGE_ASPECTS,
  type MergeConflict,
  type MergeSide,
  type MergeSummary,
} from "@shared/boardTemplateMerge";
import {
  BOARD_COLORS,
  type BoardColor,
  type BoardElement,
  type BoardElementType,
  type ConnectorEnd,
  type RichLine,
} from "@shared/boards";
import { t } from "@/i18n";
import { COLOR_LABELS, SHAPE_LABELS } from "./editor/tools";

/**
 * Choix d'une fusion de copie de modèle : pour chaque aspect que le modèle et la copie ont changé chacun à sa façon (ou
 * chaque élément ajouté, retiré, retouché d'un côté), garder la version du modèle ou celle de la copie. La fenêtre se
 * tient à droite, sans masquer le tableau : « Voir » y montre l'élément concerné.
 */
const props = defineProps<{
  conflicts: MergeConflict[];
  summary: MergeSummary;
  name: string;
  baseKnown: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{
  apply: [choices: Map<string, MergeSide>];
  locate: [key: string];
}>();
const visible = defineModel<boolean>("visible", { required: true });

const choices = ref(new Map<string, MergeSide>());
watch(
  () => [visible.value, props.conflicts] as const,
  ([open]) => {
    if (open) choices.value = new Map();
  },
);

const choose = (id: string, side: MergeSide) => {
  choices.value = new Map(choices.value).set(id, side);
};
const chooseAll = (side: MergeSide) => {
  choices.value = new Map(
    props.conflicts.map((conflict) => [conflict.id, side]),
  );
};
const done = computed(
  () =>
    props.conflicts.filter((conflict) => choices.value.has(conflict.id)).length,
);
const automatic = computed(
  () =>
    props.summary.fromTemplate + props.summary.added + props.summary.removed,
);

/** Les conflits rangés par élément. */
const groups = computed(() => {
  const byKey = new Map<
    string,
    {
      key: string;
      type: BoardElementType;
      label: string;
      onBoard: boolean;
      items: MergeConflict[];
    }
  >();
  for (const conflict of props.conflicts) {
    let group = byKey.get(conflict.key);
    if (!group) {
      group = {
        key: conflict.key,
        type: conflict.type,
        label: conflict.label,
        onBoard: true,
        items: [],
      };
      byKey.set(conflict.key, group);
    }
    if (conflict.kind === "removed-in-instance") group.onBoard = false;
    group.items.push(conflict);
  }
  return [...byKey.values()];
});

const TYPE_LABELS: Record<BoardElementType, string> = {
  shape: "Forme",
  text: "Texte",
  sticky: "Post-it",
  frame: "Section",
  mind: "Nœud de carte mentale",
  path: "Dessin",
  fast: "Objet FastBoard",
  table: "Tableau",
  chart: "Graphique",
  icon: "Icône",
  image: "Image",
  mockup: "Composant de maquette",
  connector: "Lien",
};
const TYPE_ICONS: Record<BoardElementType, string> = {
  shape: "pi pi-stop",
  text: "pi pi-align-left",
  sticky: "pi pi-clone",
  frame: "pi pi-th-large",
  mind: "pi pi-sitemap",
  path: "pi pi-pencil",
  fast: "pi pi-link",
  table: "pi pi-table",
  chart: "pi pi-chart-bar",
  icon: "pi pi-star",
  image: "pi pi-image",
  mockup: "pi pi-desktop",
  connector: "pi pi-arrow-right",
};

const ASPECT_LABELS: Record<string, string> = {
  [MERGE_ASPECTS.position]: "Position",
  [MERGE_ASPECTS.size]: "Dimensions",
  [MERGE_ASPECTS.whole]: "Élément entier",
  [MERGE_ASPECTS.presence]: "Présence",
  text: "Texte",
  title: "Titre",
  label: "Libellé",
  name: "Nom",
  color: "Couleur",
  fill: "Remplissage",
  shape: "Forme",
  size: "Taille du texte",
  align: "Alignement",
  parent: "Rattachement",
  direction: "Sens",
  points: "Tracé à main levée",
  width: "Épaisseur",
  highlighter: "Surligneur",
  ref: "Objet lié",
  icon: "Icône",
  stroke: "Épaisseur du trait",
  asset: "Fichier",
  kind: "Composant",
  variant: "Variante",
  checked: "Coché",
  value: "Valeur",
  rows: "Contenu",
  chart: "Type de graphique",
  source: "Données",
  from: "Départ",
  to: "Arrivée",
  route: "Tracé",
  dashed: "Pointillés",
  arrowStart: "Flèche au départ",
  arrowEnd: "Flèche à l’arrivée",
  weight: "Épaisseur",
  waypoints: "Points de passage",
  jump: "Croisements",
  animation: "Animation",
  animationReverse: "Animation inversée",
  animationColor: "Couleur de l’animation",
  animationSpeed: "Vitesse de l’animation",
};
const LOOK_LABELS: Record<string, string> = {
  fill: "Style : fond",
  stroke: "Style : contour",
  text: "Style : couleur du texte",
  width: "Style : épaisseur",
  dash: "Style : pointillés",
  rotate: "Style : rotation",
  flipH: "Style : miroir horizontal",
  flipV: "Style : miroir vertical",
  opacity: "Style : opacité",
  radius: "Style : coins arrondis",
  callout: "Style : bulle",
  fontSize: "Style : taille du texte",
  font: "Style : police",
  bold: "Style : gras",
  italic: "Style : italique",
  underline: "Style : souligné",
  align: "Style : alignement",
  valign: "Style : alignement vertical",
  pad: "Style : marges",
  nowrap: "Style : sans retour à la ligne",
  rich: "Style : mise en forme du texte",
  stretch: "Style : étirement",
};

const FORMAT_LABELS: Record<string, string> = {
  bold: "Texte : gras",
  italic: "Texte : italique",
  underline: "Texte : souligné",
  strike: "Texte : barré",
  color: "Texte : couleur",
  size: "Texte : taille",
  font: "Texte : police",
  align: "Texte : alignement",
};

function aspectLabel(aspect: string): string {
  if (aspect.startsWith("format.")) {
    const setting = aspect.slice(7);
    return FORMAT_LABELS[setting] ? t(FORMAT_LABELS[setting]) : aspect;
  }
  if (aspect.startsWith("look.")) {
    const setting = aspect.slice(5);
    return LOOK_LABELS[setting]
      ? t(LOOK_LABELS[setting])
      : t("Style : {name}", { name: setting });
  }
  return ASPECT_LABELS[aspect] ? t(ASPECT_LABELS[aspect]) : aspect;
}

/** Ce qui s'est passé de chaque côté. */
function situation(conflict: MergeConflict): string {
  if (conflict.kind === "removed-in-instance")
    return conflict.baseKnown
      ? t("Supprimé de cette copie, modifié dans le modèle")
      : t("Dans le modèle, absent de cette copie");
  if (conflict.kind === "removed-in-template")
    return conflict.baseKnown
      ? t("Retiré du modèle, retouché sur cette copie")
      : t("Sur cette copie, absent du modèle");
  return conflict.baseKnown
    ? t("Changé dans le modèle et sur cette copie")
    : t("Différent dans le modèle et sur cette copie");
}

const COLOR_ASPECTS = new Set([
  "color",
  "animationColor",
  "look.fill",
  "look.stroke",
  "look.text",
  "format.color",
]);
const round = (value: number) => Math.round(value * 10) / 10;
const excerpt = (text: string, max = 140) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

interface Preview {
  text: string;
  swatch?: string;
  muted?: boolean;
}

function preview(conflict: MergeConflict, side: MergeSide): Preview {
  const { aspect } = conflict;
  if (aspect === MERGE_ASPECTS.presence) {
    if (conflict.kind === "removed-in-instance") {
      if (side === "template")
        return {
          text: conflict.baseKnown
            ? t("Le remettre, avec les changements du modèle")
            : t("L’ajouter à la copie"),
        };
      return {
        text: conflict.baseKnown
          ? t("Le laisser supprimé")
          : t("Ne pas l’ajouter"),
      };
    }
    return {
      text:
        side === "template"
          ? t("Le retirer, comme dans le modèle")
          : t("Le garder sur la copie"),
    };
  }
  const value = side === "template" ? conflict.template : conflict.instance;
  if (value === undefined || value === null)
    return { text: t("(aucun)"), muted: true };
  if (aspect === MERGE_ASPECTS.whole) {
    const element = value as BoardElement;
    return {
      text: `${t(TYPE_LABELS[element.type])}${conflict.label ? ` · ${conflict.label}` : ""}`,
    };
  }
  if (aspect === MERGE_ASPECTS.position) {
    const [x, y] = value as [number, number];
    return { text: `x ${round(x)} · y ${round(y)}` };
  }
  if (aspect === MERGE_ASPECTS.size) {
    const [w, h] = value as [number, number];
    return { text: `${round(w)} × ${round(h)}` };
  }
  if (COLOR_ASPECTS.has(aspect) && typeof value === "string") {
    if ((BOARD_COLORS as readonly string[]).includes(value))
      return {
        text: t(COLOR_LABELS[value as BoardColor]),
        swatch: BOARD_PALETTE[value as BoardColor].stroke,
      };
    return { text: value, swatch: value };
  }
  if (aspect === "shape" && typeof value === "string" && value in SHAPE_LABELS)
    return { text: t(SHAPE_LABELS[value as keyof typeof SHAPE_LABELS]) };
  if (aspect === "size" && typeof value === "string")
    return { text: value.toUpperCase() };
  if ((aspect === "from" || aspect === "to") && typeof value === "object") {
    const end = value as ConnectorEnd;
    return {
      text: end.id
        ? t("Accroché à un élément")
        : t("Libre ({x}, {y})", { x: round(end.x), y: round(end.y) }),
    };
  }
  if (aspect === "look.rich" && Array.isArray(value))
    return {
      text: excerpt(
        (value as RichLine[])
          .map((line) => line.r.map((run) => run.t).join(""))
          .join("\n"),
      ),
    };
  if (aspect === "points" && Array.isArray(value))
    return {
      text: t("{n} point|{n} points", { n: Math.floor(value.length / 2) }),
    };
  if (aspect === "waypoints" && Array.isArray(value))
    return {
      text: t("{n} point de passage|{n} points de passage", {
        n: value.length,
      }),
    };
  if (aspect === "rows" && Array.isArray(value))
    return {
      text: excerpt(
        (value as string[][]).map((row) => row.join(" · ")).join("\n"),
      ),
    };
  if (typeof value === "boolean") return { text: value ? t("Oui") : t("Non") };
  if (typeof value === "number") return { text: String(round(value)) };
  if (typeof value === "string")
    return value
      ? { text: excerpt(value) }
      : { text: t("(vide)"), muted: true };
  return { text: excerpt(JSON.stringify(value), 100) };
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    :modal="false"
    position="right"
    :draggable="false"
    :header="$t('Appliquer les changements du modèle')"
    class="merge-dialog"
    :style="{ width: 'min(34rem, calc(100vw - 2rem))' }"
    data-test="template-merge-dialog"
  >
    <p class="muted small intro">
      {{
        $t(
          "Le modèle « {name} » et cette copie ont changé les mêmes choses. Pour chaque différence, choisissez la version à garder.",
          { name },
        )
      }}
    </p>
    <div v-if="automatic || summary.keptFromInstance" class="chips">
      <span v-if="automatic" class="chip"
        ><i class="pi pi-download"></i>
        {{
          $t(
            "{n} changement repris du modèle|{n} changements repris du modèle",
            { n: automatic },
          )
        }}</span
      >
      <span v-if="summary.keptFromInstance" class="chip"
        ><i class="pi pi-pencil"></i>
        {{
          $t(
            "{n} retouche de la copie gardée|{n} retouches de la copie gardées",
            { n: summary.keptFromInstance },
          )
        }}</span
      >
    </div>
    <Message
      v-if="!baseKnown"
      severity="warn"
      :closable="false"
      size="small"
      class="unknown"
      >{{
        $t(
          "La version du modèle d’où vient cette copie n’est plus connue : toutes les différences sont listées.",
        )
      }}</Message
    >
    <div class="bulk">
      <Button
        :label="$t('Tout prendre du modèle')"
        icon="pi pi-clone"
        size="small"
        severity="secondary"
        outlined
        data-test="merge-all-template"
        @click="chooseAll('template')"
      />
      <Button
        :label="$t('Tout garder de la copie')"
        icon="pi pi-pencil"
        size="small"
        severity="secondary"
        outlined
        data-test="merge-all-instance"
        @click="chooseAll('instance')"
      />
    </div>

    <section
      v-for="group in groups"
      :key="group.key"
      class="element"
      :data-test="`merge-element-${group.key}`"
    >
      <header class="element-head">
        <i :class="TYPE_ICONS[group.type]"></i>
        <span class="element-name"
          >{{ $t(TYPE_LABELS[group.type])
          }}<template v-if="group.label">
            · <span class="label">{{ group.label }}</span></template
          ></span
        >
        <Button
          v-if="group.onBoard"
          v-tooltip.top="$t('Voir sur le tableau')"
          icon="pi pi-eye"
          text
          rounded
          size="small"
          :aria-label="$t('Voir sur le tableau')"
          @click="emit('locate', group.key)"
        />
      </header>
      <div v-for="conflict in group.items" :key="conflict.id" class="conflict">
        <div class="aspect">
          <strong>{{ aspectLabel(conflict.aspect) }}</strong>
          <span class="muted small">{{ situation(conflict) }}</span>
        </div>
        <div
          class="options"
          role="radiogroup"
          :aria-label="aspectLabel(conflict.aspect)"
        >
          <button
            v-for="side in ['template', 'instance'] as const"
            :key="side"
            type="button"
            role="radio"
            class="option"
            :class="{ chosen: choices.get(conflict.id) === side }"
            :aria-checked="choices.get(conflict.id) === side"
            :data-test="`merge-${side}-${conflict.id}`"
            @click="choose(conflict.id, side)"
          >
            <span class="side">
              <i
                :class="side === 'template' ? 'pi pi-clone' : 'pi pi-pencil'"
              ></i>
              {{ side === "template" ? $t("Modèle") : $t("Cette copie") }}
              <i
                v-if="choices.get(conflict.id) === side"
                class="pi pi-check-circle check"
              ></i>
            </span>
            <span
              v-for="shown in [preview(conflict, side)]"
              :key="0"
              class="value"
              :class="{ muted: shown.muted }"
            >
              <span
                v-if="shown.swatch"
                class="swatch"
                :style="{ background: shown.swatch }"
              ></span>
              {{ shown.text }}
            </span>
          </button>
        </div>
      </div>
    </section>

    <template #footer>
      <span class="muted small progress">{{
        $t("{done} sur {total} choisis", { done, total: conflicts.length })
      }}</span>
      <Button
        :label="$t('Annuler')"
        severity="secondary"
        text
        @click="visible = false"
      />
      <Button
        :label="$t('Appliquer')"
        icon="pi pi-check"
        :loading="busy"
        :disabled="done < conflicts.length"
        data-test="merge-apply"
        @click="emit('apply', new Map(choices))"
      />
    </template>
  </Dialog>
</template>

<style scoped>
.intro {
  margin: 0 0 0.75rem;
  line-height: 1.45;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.6rem;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.15rem 0.6rem;
  border-radius: 999px;
  background: var(--fb-panel-alt);
  font-size: 0.8rem;
}
.unknown {
  margin-bottom: 0.6rem;
}
.bulk {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
}
.element {
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  padding: 0.5rem 0.75rem 0.75rem;
  margin-bottom: 0.65rem;
}
.element-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-weight: 600;
  min-height: 2rem;
}
.element-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.element-name .label {
  font-weight: 400;
}
.conflict + .conflict {
  border-top: 1px dashed var(--fb-border);
  margin-top: 0.6rem;
  padding-top: 0.6rem;
}
.aspect {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.15rem 0.5rem;
  margin: 0.25rem 0 0.4rem;
}
.options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}
.option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.3rem;
  padding: 0.5rem 0.65rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s,
    background 0.15s;
}
.option:hover {
  border-color: var(--fb-accent);
}
.option:focus-visible {
  outline: 2px solid var(--fb-accent);
  outline-offset: 2px;
}
.option.chosen {
  border-color: var(--fb-accent);
  background: var(--fb-accent-soft);
}
.side {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 100%;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--fb-muted);
}
.check {
  margin-left: auto;
  color: var(--fb-accent);
}
.value {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  white-space: pre-line;
  word-break: break-word;
  font-size: 0.9rem;
}
.swatch {
  flex: none;
  width: 0.95rem;
  height: 0.95rem;
  margin-top: 0.15rem;
  border-radius: 4px;
  border: 1px solid var(--fb-border);
}
.progress {
  margin-right: auto;
}
@media (max-width: 520px) {
  .options {
    grid-template-columns: 1fr;
  }
}
</style>
