<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Dialog from 'primevue/dialog';
import InputNumber from 'primevue/inputnumber';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import Textarea from 'primevue/textarea';
import { propertyYaml, type DocProperty } from '@shared/docProperties';
import { boundValue, buttonSource, componentValue, inputSource, propertyOfValue, propertyValue, withFieldValue, type MetaBindArgument, type MetaBindValue } from '@shared/metaBind';
import { copyText } from '@/utils/docRender';
import { t } from '@/i18n';
import { metaBindButtonHtml, metaBindHtml, wireMetaBind } from '@/utils/metaBind';
import { componentTypes, type ComponentKind } from './editor/metaBindTypes';

/**
 * « Insérer → Composant » : compose un champ Meta Bind sans écrire sa syntaxe. On choisit le type, la propriété liée
 * (parmi celles de la note, ou une nouvelle), les options ; l'aperçu se manipule comme dans la note, et le code produit
 * reste visible. La propriété manquante est ajoutée au bloc --- avec sa valeur de départ.
 *
 * Pour une propriété (`property-mode`, depuis le tableau des propriétés) : le composant devient l'affichage de la
 * propriété elle-même. Il s'écrit en commentaire sur sa ligne (`note: 6 # INPUT[slider(maxValue(10))]`) ; le nom et la
 * valeur sont créés en même temps. Une propriété existante (`preset-key`) garde son nom et sa valeur quand elle convient.
 */
export interface ComponentInsert {
  /** Texte à insérer : un champ en ligne, ou un bloc pour un bouton. */
  text: string;
  block: boolean;
  /** Propriété à créer (absente de la note), ou celle qui reçoit le composant. */
  property: { key: string; value: MetaBindValue } | null;
  /** Composant d'une propriété (`INPUT[…]` sans propriété liée) : à écrire sur sa ligne, rien n'est inséré dans le texte. */
  component?: string;
}

const props = defineProps<{ kind: ComponentKind | null; properties: ReadonlyMap<string, DocProperty>; propertyMode?: boolean; presetKey?: string | null }>();
const visible = defineModel<boolean>('visible', { required: true });
const emit = defineEmits<{ insert: [result: ComponentInsert] }>();

// Le composant d'une propriété en montre et modifie la valeur : ni calcul, ni bouton.
const types = computed(() => componentTypes().filter((type) => !props.propertyMode || (type.id !== 'view' && type.id !== 'button')));
const kind = ref<ComponentKind>('toggle');
const target = ref('');
const create = ref(true);
const placeholder = ref('');
const min = ref(0);
const max = ref(10);
const step = ref(1);
const labels = ref(true);
const choices = ref<Array<{ value: string; label: string }>>([]);
const expression = ref('');
const viewKind = ref<'math' | 'text'>('math');
const buttonLabel = ref('');
const buttonStyle = ref<'default' | 'primary' | 'destructive' | 'plain'>('primary');
const action = ref<'set' | 'evaluate' | 'open'>('set');
const actionValue = ref('');
const link = ref('');
const targetInput = ref<{ $el: HTMLInputElement } | null>(null);

const known = computed(() => [...props.properties.keys()]);
const exists = computed(() => [...props.properties.keys()].some((key) => key.toLowerCase() === target.value.trim().toLowerCase()));
const isInput = computed(() => kind.value !== 'view' && kind.value !== 'button');
const hasOptions = computed(() => kind.value === 'inlineSelect' || kind.value === 'select' || kind.value === 'multiSelect');
const hasRange = computed(() => kind.value === 'slider' || kind.value === 'progressBar');

watch(visible, (open) => {
  if (!open) return;
  kind.value = props.kind ?? 'toggle';
  reset();
  void nextTick(() => targetInput.value?.$el.focus());
});
watch(kind, () => reset());

/** Valeurs de départ selon le type : un nom de propriété libre et des réglages raisonnables. */
function reset(): void {
  const base: Record<ComponentKind, string> = {
    toggle: t('fait'),
    text: t('titre'),
    textArea: t('résumé'),
    number: t('quantité'),
    slider: t('note'),
    progressBar: t('avancement'),
    inlineSelect: t('statut'),
    select: t('priorité'),
    multiSelect: t('catégories'),
    date: t('échéance'),
    time: t('heure'),
    inlineList: t('participants'),
    view: '',
    button: t('compteur'),
  };
  let name = base[kind.value];
  for (let number = 2; name && props.properties.has(name) && kind.value !== 'button'; number += 1) name = `${base[kind.value]} ${number}`;
  target.value = props.presetKey ?? name;
  create.value = true;
  placeholder.value = '';
  [min.value, max.value, step.value] = kind.value === 'progressBar' ? [0, 100, 5] : [0, 10, 1];
  labels.value = true;
  choices.value =
    kind.value === 'inlineSelect'
      ? [
          { value: t('à faire'), label: '' },
          { value: t('en cours'), label: '' },
          { value: t('terminé'), label: '' },
        ]
      : kind.value === 'select'
        ? [
            { value: t('basse'), label: '' },
            { value: t('normale'), label: '' },
            { value: t('haute'), label: '' },
          ]
        : [
            { value: t('design'), label: '' },
            { value: t('technique'), label: '' },
          ];
  // Une propriété existante : ses valeurs font partie des options proposées.
  const present = props.presetKey ? propertyValue(boundValue(props.properties, props.presetKey)) : null;
  const kept = (Array.isArray(present) ? present : typeof present === 'string' && present.trim() ? [present.trim()] : []).filter((value) => !choices.value.some((choice) => choice.value === value));
  if (hasOptions.value && kept.length) choices.value = [...kept.map((value) => ({ value, label: '' })), ...choices.value];
  const numbers = known.value.filter((key) => typeof propertyValue(props.properties.get(key)) === 'number');
  expression.value = numbers.length >= 2 ? `{${numbers[0]}} * {${numbers[1]}}` : numbers.length ? `{${numbers[0]}} * 2` : '';
  viewKind.value = 'math';
  buttonLabel.value = t('+1');
  buttonStyle.value = 'primary';
  action.value = 'evaluate';
  actionValue.value = 'x + 1';
  link.value = '';
}

const args = computed<MetaBindArgument[]>(() => {
  const list: MetaBindArgument[] = [];
  if (hasRange.value) {
    if (kind.value === 'slider' && labels.value) list.push({ name: 'addLabels', values: [] });
    list.push({ name: 'minValue', values: [String(min.value)] }, { name: 'maxValue', values: [String(max.value)] });
    if (step.value !== 1) list.push({ name: 'stepSize', values: [String(step.value)] });
  }
  if (hasOptions.value) {
    for (const choice of choices.value) {
      if (!choice.value.trim()) continue;
      list.push({ name: 'option', values: choice.label.trim() && choice.label.trim() !== choice.value.trim() ? [choice.value.trim(), choice.label.trim()] : [choice.value.trim()] });
    }
  }
  if ((kind.value === 'text' || kind.value === 'textArea' || kind.value === 'inlineList') && placeholder.value.trim()) list.push({ name: 'placeholder', values: [placeholder.value.trim()] });
  return list;
});

const key = computed(() => target.value.trim().replace(/[:[\]]/g, ''));

/** Code Meta Bind produit. */
const source = computed(() => {
  if (kind.value === 'view') return `VIEW[${expression.value.trim()}]${viewKind.value === 'text' ? '[text]' : ''}`;
  if (kind.value === 'button') {
    const update = action.value !== 'open';
    return buttonSource({
      label: buttonLabel.value.trim() || t('Bouton'),
      style: buttonStyle.value,
      tooltip: '',
      actions: [update ? { type: 'updateMetadata', bindTarget: key.value, evaluate: action.value === 'evaluate', value: actionValue.value.trim() } : { type: 'open', link: link.value.trim() }],
    });
  }
  return inputSource(kind.value, args.value, key.value);
});

/** Valeur de départ d'une propriété créée. */
const startValue = computed<MetaBindValue>(() => {
  switch (kind.value) {
    case 'toggle':
      return false;
    case 'number':
      return 0;
    case 'slider':
    case 'progressBar':
      return min.value;
    case 'inlineSelect':
    case 'select':
      return choices.value.find((choice) => choice.value.trim())?.value.trim() ?? '';
    case 'multiSelect':
    case 'inlineList':
      return [];
    case 'button':
      return action.value === 'evaluate' ? 0 : '';
    default:
      return '';
  }
});
const needsProperty = computed(() => (isInput.value || (kind.value === 'button' && action.value !== 'open')) && key.value !== '' && !exists.value);

/** Valeur de la propriété avec le composant : l'actuelle si le composant sait la montrer, sinon celle de départ. */
const initialValue = computed<MetaBindValue>(() => {
  const present = componentValue(kind.value, propertyValue(boundValue(props.properties, key.value)));
  return present === null || (Array.isArray(present) && !present.length && !Array.isArray(startValue.value)) ? startValue.value : present;
});
/** Composant d'une propriété : sa déclaration seule, la propriété liée étant celle de la ligne. */
const component = computed(() => inputSource(kind.value, args.value, ''));

// --- Aperçu : manipulable, sur une copie des valeurs (rien n'est écrit tant qu'on n'insère pas) ---
const preview = ref<HTMLElement | null>(null);
const trial = ref(new Map<string, DocProperty>());
watch([visible, source], () => {
  const copy = new Map(props.properties);
  if (props.propertyMode && key.value) {
    const existing = [...copy.keys()].find((entry) => entry.toLowerCase() === key.value.toLowerCase()) ?? key.value;
    copy.set(existing, toProperty(existing, initialValue.value));
  } else if (needsProperty.value) copy.set(key.value, toProperty(key.value, startValue.value));
  trial.value = copy;
});
function toProperty(name: string, value: MetaBindValue): DocProperty {
  if (Array.isArray(value)) return { key: name, type: 'list', values: value };
  if (typeof value === 'boolean') return { key: name, type: 'checkbox', values: [String(value)] };
  if (typeof value === 'number') return { key: name, type: 'number', values: [String(value)] };
  return { key: name, type: value ? 'text' : 'empty', values: value ? [value] : [] };
}
const trialValue = computed(() => propertyValue([...trial.value.values()].find((property) => property.key.toLowerCase() === key.value.toLowerCase())));
/** Ligne(s) écrites dans le bloc --- pour une propriété avec son composant. */
const propertyCode = computed(() => {
  const { type, values } = propertyOfValue(key.value, trialValue.value ?? initialValue.value);
  return propertyYaml(key.value, type, values, component.value).join('\n');
});
const previewHtml = computed(() => (kind.value === 'button' ? metaBindButtonHtml(source.value.split('\n').slice(1, -1).join('\n'), true) : metaBindHtml(source.value, trial.value, true)));
watch(preview, (root) => {
  if (!root) return;
  wireMetaBind(root, {
    values: () => trial.value,
    apply: ({ target: name, value }) => {
      if (!name) return;
      const next = new Map(trial.value);
      const existing = [...next.keys()].find((entry) => entry.toLowerCase() === name.toLowerCase()) ?? name;
      next.set(existing, toProperty(existing, value));
      trial.value = next;
    },
    open: () => undefined,
    copy: (markdown) => void copyText(markdown),
  });
});

const invalid = computed(() => {
  if (kind.value === 'view') return !expression.value.trim();
  if (kind.value === 'button' && action.value === 'open') return !link.value.trim() || !buttonLabel.value.trim();
  if (hasOptions.value && !choices.value.some((choice) => choice.value.trim())) return true;
  if (hasRange.value && max.value <= min.value) return true;
  // Étiquettes, alias et classes ont leur propre affichage : pas de composant.
  if (props.propertyMode && /^(tags?|aliases|alias|cssclass(es)?)$/i.test(key.value)) return true;
  return !key.value;
});

function insertVariable(name: string): void {
  expression.value = `${expression.value}${expression.value && !/\s$/.test(expression.value) ? ' ' : ''}{${name}}`;
}

function submit(): void {
  if (invalid.value) return;
  // La valeur choisie dans l'aperçu est écrite dans le composant (defaultValue) : copié ailleurs, il la garde.
  const chosen = isInput.value ? trialValue.value : null;
  if (props.propertyMode) {
    emit('insert', { text: '', block: false, property: { key: key.value, value: chosen ?? initialValue.value }, component: component.value });
    visible.value = false;
    return;
  }
  const written = isInput.value && chosen !== null ? withFieldValue(source.value, chosen) : source.value;
  emit('insert', {
    text: kind.value === 'button' ? source.value : `\`${written}\``,
    block: kind.value === 'button',
    property: needsProperty.value && create.value ? { key: key.value, value: chosen ?? startValue.value } : null,
  });
  visible.value = false;
}

const styleOptions = computed(() => [
  { value: 'primary', label: t('Principal') },
  { value: 'default', label: t('Normal') },
  { value: 'destructive', label: t('Danger') },
  { value: 'plain', label: t('Discret') },
]);
const actionOptions = computed(() => [
  { value: 'evaluate', label: t('Calculer une propriété (x = valeur actuelle)') },
  { value: 'set', label: t('Donner une valeur à une propriété') },
  { value: 'open', label: t('Ouvrir un lien ou une note') },
]);
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="propertyMode ? $t('Propriété avec un composant') : $t('Insérer un composant')" :style="{ width: 'min(52rem, 96vw)' }" class="mb-dialog">
    <form class="layout" @submit.prevent="submit">
      <nav class="types" :aria-label="$t('Type de composant')">
        <button v-for="type in types" :key="type.id" type="button" class="type" :class="{ active: kind === type.id }" :title="type.hint" :data-type="type.id" @click="kind = type.id">
          <i :class="type.icon"></i><span>{{ type.label }}</span>
        </button>
      </nav>

      <div class="settings">
        <p class="muted hint">{{ types.find((type) => type.id === kind)?.hint }}</p>

        <div v-if="propertyMode" class="field">
          <label for="mb-target">{{ $t('Nom de la propriété') }}</label>
          <InputText id="mb-target" ref="targetInput" v-model="target" autocomplete="off" fluid :disabled="Boolean(presetKey)" data-test="mb-target" />
          <small class="muted">{{ exists ? $t('Le composant affiche et modifie la valeur de cette propriété.') : $t('La propriété est créée avec le composant et sa valeur.') }}</small>
        </div>
        <div v-else-if="isInput || (kind === 'button' && action !== 'open')" class="field">
          <label for="mb-target">{{ kind === 'button' ? $t('Propriété changée') : $t('Propriété liée') }}</label>
          <InputText id="mb-target" ref="targetInput" v-model="target" list="mb-known" autocomplete="off" fluid data-test="mb-target" />
          <datalist id="mb-known"><option v-for="name in known" :key="name" :value="name"></option></datalist>
          <label v-if="needsProperty" class="check">
            <Checkbox v-model="create" binary input-id="mb-create" />
            <span>{{ $t('Ajouter « {name} » aux propriétés de la note', { name: key }) }}</span>
          </label>
          <small v-else-if="key" class="muted">{{ $t('Propriété existante : le champ affiche et modifie sa valeur.') }}</small>
        </div>

        <div v-if="kind === 'text' || kind === 'textArea' || kind === 'inlineList'" class="field">
          <label for="mb-placeholder">{{ $t('Texte d’aide (facultatif)') }}</label>
          <InputText id="mb-placeholder" v-model="placeholder" fluid />
        </div>

        <div v-if="hasRange" class="row">
          <div class="field"><label for="mb-min">{{ $t('Minimum') }}</label><InputNumber v-model="min" input-id="mb-min" :max-fraction-digits="3" fluid /></div>
          <div class="field"><label for="mb-max">{{ $t('Maximum') }}</label><InputNumber v-model="max" input-id="mb-max" :max-fraction-digits="3" fluid :invalid="max <= min" /></div>
          <div class="field"><label for="mb-step">{{ $t('Pas') }}</label><InputNumber v-model="step" input-id="mb-step" :min="0.001" :max-fraction-digits="3" fluid /></div>
        </div>
        <label v-if="kind === 'slider'" class="check"><Checkbox v-model="labels" binary input-id="mb-labels" /><span>{{ $t('Afficher le minimum et le maximum') }}</span></label>

        <div v-if="hasOptions" class="field">
          <span class="field-label">{{ $t('Options') }}</span>
          <div v-for="(choice, index) in choices" :key="index" class="option-row">
            <InputText v-model="choice.value" :placeholder="$t('Valeur')" :aria-label="$t('Valeur')" />
            <InputText v-model="choice.label" :placeholder="$t('Libellé (facultatif)')" :aria-label="$t('Libellé')" />
            <Button icon="pi pi-times" text severity="secondary" :aria-label="$t('Retirer')" :disabled="choices.length < 2" @click="choices.splice(index, 1)" />
          </div>
          <Button :label="$t('Ajouter une option')" icon="pi pi-plus" text size="small" class="add" @click="choices.push({ value: '', label: '' })" />
        </div>

        <template v-if="kind === 'view'">
          <div class="field">
            <label for="mb-expression">{{ $t('Calcul ou texte') }}</label>
            <Textarea id="mb-expression" v-model="expression" rows="2" auto-resize fluid :placeholder="'{prix} * {quantité}'" />
            <div v-if="known.length" class="chips">
              <span class="muted small">{{ $t('Insérer :') }}</span>
              <button v-for="name in known" :key="name" type="button" class="chip" @click="insertVariable(name)">{{ name }}</button>
            </div>
          </div>
          <div class="field">
            <label for="mb-view-kind">{{ $t('Affichage') }}</label>
            <Select v-model="viewKind" input-id="mb-view-kind" :options="[{ value: 'math', label: $t('Résultat du calcul') }, { value: 'text', label: $t('Texte, propriétés remplacées') }]" option-label="label" option-value="value" fluid />
          </div>
        </template>

        <template v-if="kind === 'button'">
          <div class="row">
            <div class="field"><label for="mb-label">{{ $t('Libellé') }}</label><InputText id="mb-label" v-model="buttonLabel" fluid /></div>
            <div class="field"><label for="mb-style">{{ $t('Style') }}</label><Select v-model="buttonStyle" input-id="mb-style" :options="styleOptions" option-label="label" option-value="value" fluid /></div>
          </div>
          <div class="field">
            <label for="mb-action">{{ $t('Au clic') }}</label>
            <Select v-model="action" input-id="mb-action" :options="actionOptions" option-label="label" option-value="value" fluid />
          </div>
          <div v-if="action !== 'open'" class="field">
            <label for="mb-value">{{ action === 'evaluate' ? $t('Calcul (x : valeur actuelle, ex. x + 1)') : $t('Nouvelle valeur') }}</label>
            <InputText id="mb-value" v-model="actionValue" fluid />
          </div>
          <div v-else class="field">
            <label for="mb-link">{{ $t('Lien (adresse web ou [[Note]])') }}</label>
            <InputText id="mb-link" v-model="link" fluid placeholder="[[Note]]" />
          </div>
        </template>

        <div class="preview-box">
          <span class="field-label">{{ $t('Aperçu (manipulable)') }}</span>
          <!-- eslint-disable-next-line vue/no-v-html -- HTML échappé par metaBindHtml. -->
          <div ref="preview" class="preview markdown" data-test="mb-preview" v-html="previewHtml"></div>
          <code class="code" data-test="mb-code">{{ propertyMode ? propertyCode : kind === 'button' ? source : `\`${source}\`` }}</code>
        </div>
      </div>
    </form>
    <template #footer>
      <Button :label="$t('Annuler')" text severity="secondary" @click="visible = false" />
      <Button :label="propertyMode ? (presetKey ? $t('Appliquer') : $t('Créer')) : $t('Insérer')" icon="pi pi-check" :disabled="invalid" data-test="mb-insert" @click="submit" />
    </template>
  </Dialog>
</template>

<style scoped>
.layout {
  display: grid;
  grid-template-columns: 12rem minmax(0, 1fr);
  gap: 1rem;
}
.types {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  max-height: 60vh;
  overflow: auto;
}
.type {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.4rem 0.6rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: pointer;
}
.type:hover {
  background: color-mix(in srgb, var(--fb-text) 6%, transparent);
}
.type.active {
  background: color-mix(in srgb, var(--fb-accent) 14%, transparent);
  color: var(--fb-accent);
  font-weight: 600;
}
.type i {
  width: 1rem;
  text-align: center;
}
.settings {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}
.hint {
  margin: 0;
  font-size: 0.85rem;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
}
.field label,
.label {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--fb-muted);
}
.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
  gap: 0.6rem;
}
.check {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.85rem;
  cursor: pointer;
}
.option-row {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 0.4rem;
}
.add {
  align-self: flex-start;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
}
.chip {
  padding: 0.05rem 0.5rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  background: transparent;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.chip:hover {
  border-color: var(--fb-accent);
}
.preview-box {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  padding: 0.75rem;
  border: 1px dashed var(--fb-border);
  border-radius: 8px;
}
.preview {
  min-height: 2rem;
}
.code {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-family: var(--fb-font-mono, ui-monospace, monospace);
  font-size: 0.8rem;
  color: var(--fb-muted);
}
@media (max-width: 640px) {
  .layout {
    grid-template-columns: 1fr;
  }
  .types {
    flex-direction: row;
    flex-wrap: wrap;
    max-height: none;
  }
}
</style>
