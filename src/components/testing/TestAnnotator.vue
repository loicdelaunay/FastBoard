<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import { ANNOTATION_COLORS, ANNOTATION_HEX, cloneJson, TEST_LIMITS, testId, type AnnotationColor, type AnnotationTextSize, type TestAnnotation, type TestMedia } from '@shared/testing';
import TestAnnotatedImage from './TestAnnotatedImage.vue';

/**
 * Annoter une image : flèches, cadres, ellipses, surlignage, flou (données sensibles), pastilles numérotées, texte et
 * tracé à main levée, en coordonnées relatives à l'image (elles la suivent à toute taille et ne la modifient pas).
 * L'outil Sélection déplace, redimensionne, recolore ou supprime une annotation ; Ctrl Z annule.
 */
const props = defineProps<{ media: TestMedia | null; readOnly?: boolean }>();
const emit = defineEmits<{ save: [media: TestMedia] }>();
const visible = defineModel<boolean>('visible', { required: true });

type Tool = 'select' | TestAnnotation['type'];
const TOOLS: Array<{ tool: Tool; label: string; key: string }> = [
  { tool: 'select', label: 'Sélection', key: 'v' },
  { tool: 'arrow', label: 'Flèche', key: 'a' },
  { tool: 'rect', label: 'Cadre', key: 'r' },
  { tool: 'ellipse', label: 'Ellipse', key: 'o' },
  { tool: 'highlight', label: 'Surligner', key: 'h' },
  { tool: 'blur', label: 'Flouter', key: 'b' },
  { tool: 'badge', label: 'Pastille numérotée', key: 'n' },
  { tool: 'text', label: 'Texte', key: 't' },
  { tool: 'pen', label: 'Crayon', key: 'p' },
];
const COLOR_LABELS: Record<AnnotationColor, string> = { red: 'Rouge', orange: 'Orange', yellow: 'Jaune', green: 'Vert', blue: 'Bleu', purple: 'Violet', black: 'Noir', white: 'Blanc' };

const tool = ref<Tool>('arrow');
const color = ref<AnnotationColor>('red');
const textSize = ref<AnnotationTextSize>('m');
const marks = ref<TestAnnotation[]>([]);
const caption = ref('');
const selectedId = ref<string | null>(null);
const undoStack = ref<string[]>([]);
const redoStack = ref<string[]>([]);
const stage = ref<HTMLElement | null>(null);

watch(visible, (open) => {
  if (!open || !props.media) return;
  marks.value = cloneJson(props.media.annotations);
  caption.value = props.media.caption;
  selectedId.value = null;
  undoStack.value = [];
  redoStack.value = [];
  tool.value = props.readOnly ? 'select' : props.media.annotations.length ? 'select' : 'arrow';
});

const shown = computed<TestMedia | null>(() => (props.media ? { ...props.media, annotations: marks.value } : null));
const selected = computed(() => marks.value.find((mark) => mark.id === selectedId.value) ?? null);
const full = computed(() => marks.value.length >= TEST_LIMITS.annotations);

function snapshot(): void {
  undoStack.value = [...undoStack.value.slice(-49), JSON.stringify(marks.value)];
  redoStack.value = [];
}
function undo(): void {
  const previous = undoStack.value.at(-1);
  if (previous === undefined) return;
  redoStack.value = [...redoStack.value, JSON.stringify(marks.value)];
  undoStack.value = undoStack.value.slice(0, -1);
  marks.value = JSON.parse(previous) as TestAnnotation[];
  if (!marks.value.some((mark) => mark.id === selectedId.value)) selectedId.value = null;
}
function redo(): void {
  const next = redoStack.value.at(-1);
  if (next === undefined) return;
  undoStack.value = [...undoStack.value, JSON.stringify(marks.value)];
  redoStack.value = redoStack.value.slice(0, -1);
  marks.value = JSON.parse(next) as TestAnnotation[];
}

// --- Géométrie ---------------------------------------------------------------------------------------------------------

const clamp = (value: number): number => Math.min(1, Math.max(0, value));
/** Proportions de l'image : les distances se mesurent à l'écran, pas en fractions. */
const aspect = computed(() => {
  const rect = stage.value?.getBoundingClientRect();
  return rect && rect.height > 0 ? rect.width / rect.height : 1;
});

function pointOf(event: PointerEvent | MouseEvent): { x: number; y: number } {
  const rect = stage.value!.getBoundingClientRect();
  return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
}

/** Distance à l'écran (en largeur d'image) entre deux points relatifs. */
const distance = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, (ay - by) / aspect.value);

function segmentDistance(p: { x: number; y: number }, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = (y2 - y1) / aspect.value;
  const px = p.x - x1;
  const py = (p.y - y1) / aspect.value;
  const length = dx * dx + dy * dy;
  const ratio = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
  return Math.hypot(px - ratio * dx, py - ratio * dy);
}

function box(mark: TestAnnotation): { x: number; y: number; w: number; h: number } {
  switch (mark.type) {
    case 'arrow':
      return { x: Math.min(mark.x1, mark.x2), y: Math.min(mark.y1, mark.y2), w: Math.abs(mark.x2 - mark.x1), h: Math.abs(mark.y2 - mark.y1) };
    case 'badge':
      return { x: mark.x - 0.035, y: mark.y - 0.035 * aspect.value, w: 0.07, h: 0.07 * aspect.value };
    case 'text': {
      const size = mark.size === 's' ? 0.022 : mark.size === 'l' ? 0.045 : 0.032;
      return { x: mark.x, y: mark.y, w: Math.min(1 - mark.x, mark.text.length * size * 0.58), h: size * 1.25 * aspect.value };
    }
    case 'pen': {
      const xs = mark.points.filter((_value, index) => index % 2 === 0);
      const ys = mark.points.filter((_value, index) => index % 2 === 1);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
    default:
      return { x: mark.x, y: mark.y, w: mark.w, h: mark.h };
  }
}

const TOLERANCE = 0.018;
function hits(mark: TestAnnotation, p: { x: number; y: number }): boolean {
  if (mark.type === 'arrow') return segmentDistance(p, mark.x1, mark.y1, mark.x2, mark.y2) < TOLERANCE;
  if (mark.type === 'pen') {
    for (let index = 0; index + 3 < mark.points.length; index += 2) {
      if (segmentDistance(p, mark.points[index]!, mark.points[index + 1]!, mark.points[index + 2]!, mark.points[index + 3]!) < TOLERANCE) return true;
    }
    return false;
  }
  if (mark.type === 'badge') return distance(p.x, p.y, mark.x, mark.y) < 0.04;
  const area = box(mark);
  const margin = TOLERANCE;
  return p.x >= area.x - margin && p.x <= area.x + area.w + margin && p.y >= area.y - margin * aspect.value && p.y <= area.y + area.h + margin * aspect.value;
}

/** Poignées de l'annotation choisie : coins d'un cadre, extrémités d'une flèche. */
const handles = computed<Array<{ key: string; x: number; y: number }>>(() => {
  const mark = selected.value;
  if (!mark || props.readOnly) return [];
  if (mark.type === 'arrow') return [{ key: 'start', x: mark.x1, y: mark.y1 }, { key: 'end', x: mark.x2, y: mark.y2 }];
  if (mark.type === 'rect' || mark.type === 'ellipse' || mark.type === 'highlight' || mark.type === 'blur') {
    return [
      { key: 'nw', x: mark.x, y: mark.y },
      { key: 'ne', x: mark.x + mark.w, y: mark.y },
      { key: 'sw', x: mark.x, y: mark.y + mark.h },
      { key: 'se', x: mark.x + mark.w, y: mark.y + mark.h },
    ];
  }
  return [];
});
const outline = computed(() => (selected.value && !handles.value.length ? box(selected.value) : null));

// --- Dessin ------------------------------------------------------------------------------------------------------------

type Drag =
  | { mode: 'create'; id: string; origin: { x: number; y: number } }
  | { mode: 'move'; id: string; origin: { x: number; y: number }; start: TestAnnotation }
  | { mode: 'handle'; id: string; handle: string; start: TestAnnotation };
let drag: Drag | null = null;

function update(id: string, change: (mark: TestAnnotation) => TestAnnotation): void {
  marks.value = marks.value.map((mark) => (mark.id === id ? change(mark) : mark));
}

function onPointerDown(event: PointerEvent): void {
  if (props.readOnly || event.button !== 0 || !stage.value) return;
  const p = pointOf(event);
  textDraft.value = null;
  if (tool.value === 'select') {
    const hit = [...marks.value].reverse().find((mark) => hits(mark, p));
    selectedId.value = hit?.id ?? null;
    if (hit) {
      snapshot();
      drag = { mode: 'move', id: hit.id, origin: p, start: cloneJson(hit) };
      stage.value.setPointerCapture(event.pointerId);
    }
    return;
  }
  if (full.value) return;
  if (tool.value === 'text') {
    textDraft.value = { x: p.x, y: p.y, value: '' };
    void nextTick(() => stage.value?.querySelector<HTMLInputElement>('.text-draft input')?.focus());
    return;
  }
  snapshot();
  const id = testId();
  const c = color.value;
  let mark: TestAnnotation;
  switch (tool.value) {
    case 'arrow':
      mark = { id, type: 'arrow', x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: c };
      break;
    case 'badge':
      mark = { id, type: 'badge', x: p.x, y: p.y, color: c };
      break;
    case 'pen':
      mark = { id, type: 'pen', points: [p.x, p.y], color: c };
      break;
    default:
      mark = { id, type: tool.value, x: p.x, y: p.y, w: 0, h: 0, color: c };
  }
  marks.value = [...marks.value, mark];
  selectedId.value = id;
  if (mark.type !== 'badge') {
    drag = { mode: 'create', id, origin: p };
    stage.value.setPointerCapture(event.pointerId);
  }
}

function onHandleDown(event: PointerEvent, handle: string): void {
  if (!selected.value || !stage.value) return;
  event.stopPropagation();
  snapshot();
  drag = { mode: 'handle', id: selected.value.id, handle, start: cloneJson(selected.value) };
  stage.value.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
  if (!drag) return;
  const p = pointOf(event);
  const current = drag;
  if (current.mode === 'create') {
    update(current.id, (mark) => {
      if (mark.type === 'arrow') return { ...mark, x2: p.x, y2: p.y };
      if (mark.type === 'pen') {
        const last = mark.points.slice(-2);
        // Un point tous les quelques pixels : le tracé reste léger.
        if (mark.points.length >= TEST_LIMITS.penPoints * 2 || distance(p.x, p.y, last[0]!, last[1]!) < 0.004) return mark;
        return { ...mark, points: [...mark.points, p.x, p.y] };
      }
      if (mark.type === 'badge' || mark.type === 'text') return mark;
      return { ...mark, x: Math.min(current.origin.x, p.x), y: Math.min(current.origin.y, p.y), w: Math.abs(p.x - current.origin.x), h: Math.abs(p.y - current.origin.y) };
    });
    return;
  }
  if (current.mode === 'move') {
    const dx = p.x - current.origin.x;
    const dy = p.y - current.origin.y;
    const start = current.start;
    update(current.id, () => {
      switch (start.type) {
        case 'arrow':
          return { ...start, x1: clamp(start.x1 + dx), y1: clamp(start.y1 + dy), x2: clamp(start.x2 + dx), y2: clamp(start.y2 + dy) };
        case 'pen':
          return { ...start, points: start.points.map((value, index) => clamp(value + (index % 2 === 0 ? dx : dy))) };
        case 'badge':
        case 'text':
          return { ...start, x: clamp(start.x + dx), y: clamp(start.y + dy) };
        default:
          return { ...start, x: clamp(Math.min(1 - start.w, start.x + dx)), y: clamp(Math.min(1 - start.h, start.y + dy)) };
      }
    });
    return;
  }
  const start = current.start;
  update(current.id, () => {
    if (start.type === 'arrow') return current.handle === 'start' ? { ...start, x1: p.x, y1: p.y } : { ...start, x2: p.x, y2: p.y };
    if (start.type !== 'rect' && start.type !== 'ellipse' && start.type !== 'highlight' && start.type !== 'blur') return start;
    const left = current.handle.includes('w') ? p.x : start.x;
    const right = current.handle.includes('e') ? p.x : start.x + start.w;
    const top = current.handle.includes('n') ? p.y : start.y;
    const bottom = current.handle.includes('s') ? p.y : start.y + start.h;
    return { ...start, x: Math.min(left, right), y: Math.min(top, bottom), w: Math.abs(right - left), h: Math.abs(bottom - top) };
  });
}

function onPointerUp(event: PointerEvent): void {
  if (!drag) return;
  const current = drag;
  drag = null;
  if (stage.value?.hasPointerCapture(event.pointerId)) stage.value.releasePointerCapture(event.pointerId);
  if (current.mode !== 'create') return;
  const mark = marks.value.find((entry) => entry.id === current.id);
  if (!mark) return;
  // Un simple clic ne laisse pas d'annotation vide.
  const tiny =
    (mark.type === 'arrow' && distance(mark.x1, mark.y1, mark.x2, mark.y2) < 0.015) ||
    (mark.type === 'pen' && mark.points.length < 4) ||
    ((mark.type === 'rect' || mark.type === 'ellipse' || mark.type === 'highlight' || mark.type === 'blur') && (mark.w < 0.008 || mark.h < 0.008));
  if (tiny) {
    marks.value = marks.value.filter((entry) => entry.id !== mark.id);
    undoStack.value = undoStack.value.slice(0, -1);
    selectedId.value = null;
  }
}

// --- Texte -------------------------------------------------------------------------------------------------------------

const textDraft = ref<{ x: number; y: number; value: string } | null>(null);

function commitText(): void {
  const draft = textDraft.value;
  textDraft.value = null;
  const value = draft?.value.trim().slice(0, TEST_LIMITS.annotationTextMax);
  if (!draft || !value) return;
  snapshot();
  const id = testId();
  marks.value = [...marks.value, { id, type: 'text', x: draft.x, y: draft.y, text: value, size: textSize.value, color: color.value }];
  selectedId.value = id;
}

function editSelectedText(value: string): void {
  const mark = selected.value;
  if (mark?.type !== 'text') return;
  update(mark.id, () => ({ ...mark, text: value.slice(0, TEST_LIMITS.annotationTextMax) }));
}

// --- Actions -----------------------------------------------------------------------------------------------------------

function pickColor(next: AnnotationColor): void {
  color.value = next;
  if (selected.value && selected.value.color !== next) {
    snapshot();
    update(selected.value.id, (mark) => ({ ...mark, color: next }));
  }
}

function pickSize(next: AnnotationTextSize): void {
  textSize.value = next;
  const mark = selected.value;
  if (mark?.type === 'text' && mark.size !== next) {
    snapshot();
    update(mark.id, () => ({ ...mark, size: next }));
  }
}

function removeSelected(): void {
  if (!selected.value) return;
  snapshot();
  marks.value = marks.value.filter((mark) => mark.id !== selectedId.value);
  selectedId.value = null;
}

function clearAll(): void {
  if (!marks.value.length) return;
  snapshot();
  marks.value = [];
  selectedId.value = null;
}

function onKeydown(event: KeyboardEvent): void {
  if (props.readOnly) return;
  const typing = (event.target as HTMLElement | null)?.closest('input, textarea');
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    if (typing) return;
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
    if (typing) return;
    event.preventDefault();
    redo();
    return;
  }
  if (typing) return;
  if ((event.key === 'Delete' || event.key === 'Backspace') && selected.value) {
    event.preventDefault();
    removeSelected();
    return;
  }
  if (event.key === 'Escape' && selectedId.value) {
    event.stopPropagation();
    selectedId.value = null;
    return;
  }
  const shortcut = TOOLS.find((entry) => entry.key === event.key.toLowerCase() && !event.ctrlKey && !event.metaKey && !event.altKey);
  if (shortcut) tool.value = shortcut.tool;
}

function save(): void {
  if (!props.media) return;
  commitText();
  emit('save', { ...props.media, annotations: marks.value, caption: caption.value.trim().slice(0, TEST_LIMITS.captionMax) });
  visible.value = false;
}

const cursor = computed(() => (props.readOnly ? 'default' : tool.value === 'select' ? 'default' : tool.value === 'text' ? 'text' : 'crosshair'));
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="readOnly ? media?.caption || media?.name || $t('Image') : $t('Annoter l’image')" class="annotator-dialog" :style="{ width: 'min(78rem, calc(100vw - 2rem))' }" @keydown="onKeydown">
    <div v-if="!readOnly" class="toolbar" role="toolbar" :aria-label="$t('Outils d’annotation')">
      <div class="group">
        <button
          v-for="entry in TOOLS"
          :key="entry.tool"
          v-tooltip.bottom="`${$t(entry.label)} (${entry.key.toUpperCase()})`"
          type="button"
          class="tool"
          :class="{ active: tool === entry.tool }"
          :aria-label="$t(entry.label)"
          :aria-pressed="tool === entry.tool"
          :data-test="`annotate-${entry.tool}`"
          @click="tool = entry.tool"
        >
          <svg v-if="entry.tool === 'select'" viewBox="0 0 24 24"><path d="M5 3l13 8-6 1.6L9 19z" /></svg>
          <svg v-else-if="entry.tool === 'arrow'" viewBox="0 0 24 24"><path d="M5 19L18 6M10 6h8v8" /></svg>
          <svg v-else-if="entry.tool === 'rect'" viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="12" rx="2" /></svg>
          <svg v-else-if="entry.tool === 'ellipse'" viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="8.5" ry="6.5" /></svg>
          <svg v-else-if="entry.tool === 'highlight'" viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="8" rx="1.5" class="filled" /></svg>
          <svg v-else-if="entry.tool === 'blur'" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2" stroke-dasharray="2.5 2.5" /><path d="M8 12h8M10 9h4M10 15h4" /></svg>
          <svg v-else-if="entry.tool === 'badge'" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M11 9l2-1v8" /></svg>
          <svg v-else-if="entry.tool === 'text'" viewBox="0 0 24 24"><path d="M6 6h12M12 6v13" /></svg>
          <svg v-else viewBox="0 0 24 24"><path d="M4 18c3-6 6 2 9-4s5-6 7-8" /></svg>
        </button>
      </div>
      <span class="sep" aria-hidden="true"></span>
      <div class="group colors" role="radiogroup" :aria-label="$t('Couleur')">
        <button
          v-for="entry in ANNOTATION_COLORS"
          :key="entry"
          v-tooltip.bottom="$t(COLOR_LABELS[entry])"
          type="button"
          role="radio"
          class="swatch"
          :class="{ active: (selected?.color ?? color) === entry }"
          :style="{ '--swatch': ANNOTATION_HEX[entry] }"
          :aria-checked="(selected?.color ?? color) === entry"
          :aria-label="$t(COLOR_LABELS[entry])"
          @click="pickColor(entry)"
        ></button>
      </div>
      <template v-if="tool === 'text' || selected?.type === 'text'">
        <span class="sep" aria-hidden="true"></span>
        <div class="group sizes" role="radiogroup" :aria-label="$t('Taille du texte')">
          <button v-for="size in (['s', 'm', 'l'] as const)" :key="size" type="button" role="radio" class="tool size" :class="{ active: (selected?.type === 'text' ? selected.size : textSize) === size }" :aria-checked="(selected?.type === 'text' ? selected.size : textSize) === size" @click="pickSize(size)">
            {{ size.toUpperCase() }}
          </button>
        </div>
      </template>
      <span class="grow"></span>
      <Button v-tooltip.bottom="`${$t('Annuler')} (Ctrl Z)`" icon="pi pi-undo" text rounded size="small" severity="secondary" :aria-label="$t('Annuler')" :disabled="!undoStack.length" @click="undo" />
      <Button v-tooltip.bottom="`${$t('Rétablir')} (Ctrl Y)`" icon="pi pi-refresh" text rounded size="small" severity="secondary" :aria-label="$t('Rétablir')" :disabled="!redoStack.length" @click="redo" />
      <Button v-tooltip.bottom="$t('Supprimer l’annotation')" icon="pi pi-trash" text rounded size="small" severity="secondary" :aria-label="$t('Supprimer l’annotation')" :disabled="!selected" @click="removeSelected" />
      <Button v-tooltip.bottom="$t('Tout effacer')" icon="pi pi-eraser" text rounded size="small" severity="secondary" :aria-label="$t('Tout effacer')" :disabled="!marks.length" @click="clearAll" />
    </div>

    <div class="stage-wrap">
      <div
        v-if="shown"
        ref="stage"
        class="stage"
        :style="{ cursor, aspectRatio: shown.width && shown.height ? `${shown.width} / ${shown.height}` : undefined, '--ratio': shown.width && shown.height ? shown.width / shown.height : 1.6 }"
        data-test="annotate-stage"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      >
        <TestAnnotatedImage :media="shown" :selected-id="selectedId" :controls="readOnly" />
        <div v-if="outline" class="outline" :style="{ left: `${outline.x * 100}%`, top: `${outline.y * 100}%`, width: `${outline.w * 100}%`, height: `${outline.h * 100}%` }"></div>
        <span v-for="handle in handles" :key="handle.key" class="handle" :style="{ left: `${handle.x * 100}%`, top: `${handle.y * 100}%` }" @pointerdown="onHandleDown($event, handle.key)"></span>
        <form v-if="textDraft" class="text-draft" :style="{ left: `${textDraft.x * 100}%`, top: `${textDraft.y * 100}%` }" @submit.prevent="commitText" @pointerdown.stop>
          <InputText v-model="textDraft.value" size="small" :maxlength="TEST_LIMITS.annotationTextMax" :placeholder="$t('Texte…')" :aria-label="$t('Texte de l’annotation')" @keydown.escape.stop="textDraft = null" @blur="commitText" />
        </form>
      </div>
    </div>

    <div class="foot-fields">
      <label v-if="selected?.type === 'text' && !readOnly" class="field">
        <span class="muted small">{{ $t('Texte de l’annotation') }}</span>
        <InputText :model-value="selected.text" size="small" fluid :maxlength="TEST_LIMITS.annotationTextMax" @focus="snapshot" @update:model-value="(value) => editSelectedText(String(value ?? ''))" />
      </label>
      <label v-if="!readOnly" class="field grow">
        <span class="muted small">{{ $t('Légende') }}</span>
        <InputText v-model="caption" size="small" fluid :maxlength="TEST_LIMITS.captionMax" :placeholder="$t('Ce que montre l’image (facultatif)')" />
      </label>
      <p v-else-if="media?.caption" class="caption">{{ media.caption }}</p>
      <p v-if="!readOnly" class="muted small hint">{{ $t('Glissez sur l’image pour dessiner. Avec l’outil Sélection : déplacez, redimensionnez par les poignées, Suppr retire, Ctrl Z annule.') }}</p>
    </div>

    <template v-if="!readOnly" #footer>
      <Button :label="$t('Annuler')" severity="secondary" text @click="visible = false" />
      <Button :label="$t('Enregistrer')" icon="pi pi-check" data-test="annotate-save" @click="save" />
    </template>
  </Dialog>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  margin-bottom: 0.6rem;
  padding: 0.3rem 0.4rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-panel-alt);
}
.group {
  display: flex;
  align-items: center;
  gap: 0.15rem;
}
.sep {
  width: 1px;
  height: 1.5rem;
  background: var(--fb-border);
}
.tool {
  display: grid;
  place-items: center;
  width: 2.1rem;
  height: 2.1rem;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fb-text);
  cursor: pointer;
}
.tool:hover {
  background: var(--fb-panel);
}
.tool.active {
  background: var(--fb-accent);
  color: #fff;
}
.tool svg {
  width: 1.15rem;
  height: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.tool svg .filled {
  fill: currentColor;
  fill-opacity: 0.35;
}
.tool.size {
  width: 1.9rem;
  font-size: 0.75rem;
  font-weight: 700;
}
.swatch {
  width: 1.35rem;
  height: 1.35rem;
  border: 2px solid var(--fb-panel);
  border-radius: 999px;
  background: var(--swatch);
  box-shadow: 0 0 0 1px var(--fb-border);
  cursor: pointer;
}
.swatch.active {
  box-shadow: 0 0 0 2px var(--fb-accent);
}
.grow {
  flex: 1;
}
.stage-wrap {
  display: flex;
  justify-content: center;
  max-height: 68vh;
  overflow: auto;
  border-radius: 10px;
  background: var(--fb-panel-alt);
}
.stage {
  position: relative;
  width: 100%;
  max-width: calc(68vh * var(--ratio, 2));
  touch-action: none;
  user-select: none;
}
.outline {
  position: absolute;
  border: 1.5px dashed #3b82f6;
  border-radius: 4px;
  pointer-events: none;
}
.handle {
  position: absolute;
  width: 0.8rem;
  height: 0.8rem;
  margin: -0.4rem 0 0 -0.4rem;
  border: 2px solid #3b82f6;
  border-radius: 999px;
  background: #fff;
  cursor: grab;
}
.text-draft {
  position: absolute;
  z-index: 2;
  min-width: 12rem;
}
.foot-fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  margin-top: 0.75rem;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 14rem;
}
.field.grow {
  flex: 1;
}
.hint {
  flex-basis: 100%;
  margin: 0;
}
.caption {
  margin: 0;
}
</style>
