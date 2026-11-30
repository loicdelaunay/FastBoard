import type { DocProperty } from '@shared/docProperties';
import { actionValue, argument, boundValue, fieldValue, options, parseButton, parseMetaBind, propertyValue, viewResult, type MetaBindField, type MetaBindInput, type MetaBindValue, type MetaBindWrite } from '@shared/metaBind';
import { t } from '@/i18n';

/**
 * Champs Meta Bind affichés (lecture, « Lecture et écriture », aperçu du dialogue) : leur HTML d'après la valeur des
 * propriétés, et ce qui les fait réagir. Une modification passe par `apply(propriété, valeur)`, que l'appelant écrit
 * dans le bloc `---` de la note (document partagé).
 */

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const asText = (value: MetaBindValue): string => (Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value));
const asNumber = (value: MetaBindValue, fallback: number): number => {
  const number = typeof value === 'number' ? value : Number(asText(value).replace(',', '.'));
  return asText(value) !== '' && Number.isFinite(number) ? number : fallback;
};

/** HTML d'un champ `INPUT[…]` ou `VIEW[…]` (source telle qu'écrite) ; `writable` : modifiable. */
export function metaBindHtml(source: string, values: ReadonlyMap<string, DocProperty>, writable: boolean, editable = false): string {
  const field = parseMetaBind(source);
  if (!field) return `<code>${escapeHtml(source)}</code>`;
  return fieldHtml(field, source, values, writable).replace(/<\/span>$/, `${toolsHtml(editable)}</span>`);
}

/** Petite barre au survol d'un composant : le copier (son Markdown, valeur comprise), l'ouvrir en Markdown. */
function toolsHtml(editable: boolean): string {
  const button = (tool: string, icon: string, label: string) => `<button type="button" class="mb-tool" data-mb-tool="${tool}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><i class="pi ${icon}" aria-hidden="true"></i></button>`;
  return `<span class="mb-tools" contenteditable="false">${button('copy', 'pi-copy', t('Copier le composant'))}${editable ? button('edit', 'pi-code', t('Modifier le Markdown')) : ''}</span>`;
}

function fieldHtml(field: MetaBindField, source: string, values: ReadonlyMap<string, DocProperty>, writable: boolean): string {
  const data = `data-mb="${escapeHtml(encodeURIComponent(source))}"`;
  if (field.kind === 'view') return `<span class="mb-field mb-view" ${data}>${escapeHtml(viewResult(field, values)) || '<span class="mb-empty">—</span>'}</span>`;
  if (field.unsupported) return `<span class="mb-field mb-error" ${data} title="${escapeHtml(source)}">${escapeHtml(t('Champ « {type} » non pris en charge', { type: field.type }))}</span>`;
  const value = fieldValue(field, values);
  const off = writable ? '' : ' disabled';
  const title = field.target ? ` title="${escapeHtml(field.target)}"` : '';
  const wrap = (inner: string, extra = '') => `<span class="mb-field mb-type-${field.type}${extra}" ${data}${title}>${inner}</span>`;
  const placeholder = escapeHtml(argument(field, 'placeholder'));
  switch (field.type) {
    case 'toggle': {
      const on = value === true || asText(value) === argument(field, 'onValue', '\u0000');
      return wrap(`<button type="button" class="mb-toggle" role="switch" aria-checked="${on}" data-mb-act="toggle"${off}><span class="mb-knob"></span></button>`);
    }
    case 'number':
      return wrap(`<input class="mb-input mb-number-input" type="number" step="any" value="${escapeHtml(asText(value))}" placeholder="${placeholder}"${off}>`);
    case 'textArea':
    case 'editor':
      return wrap(`<textarea class="mb-input mb-textarea" rows="2" placeholder="${placeholder}"${off}>${escapeHtml(asText(value))}</textarea>`, ' mb-block');
    case 'slider': {
      const min = asNumber(argument(field, 'minValue', '0'), 0);
      const max = asNumber(argument(field, 'maxValue', '100'), 100);
      const step = asNumber(argument(field, 'stepSize', '1'), 1);
      const current = asNumber(value, min);
      const labels = field.args.some((arg) => arg.name === 'addLabels');
      return wrap(
        `${labels ? `<span class="mb-bound">${min}</span>` : ''}<input class="mb-range" type="range" min="${min}" max="${max}" step="${step}" value="${current}"${off}>${labels ? `<span class="mb-bound">${max}</span>` : ''}<span class="mb-range-value">${escapeHtml(asText(value) || '—')}</span>`,
      );
    }
    case 'progressBar': {
      const min = asNumber(argument(field, 'minValue', '0'), 0);
      const max = asNumber(argument(field, 'maxValue', '100'), 100);
      const step = asNumber(argument(field, 'stepSize', '1'), 1);
      const current = Math.min(max, Math.max(min, asNumber(value, min)));
      const ratio = max > min ? ((current - min) / (max - min)) * 100 : 0;
      return wrap(`<span class="mb-progress" role="slider" tabindex="${writable ? 0 : -1}" aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${current}" data-min="${min}" data-max="${max}" data-step="${step}"${writable ? '' : ' aria-disabled="true"'}><span class="mb-progress-fill" style="width:${ratio}%"></span></span><span class="mb-progress-label">${escapeHtml(String(current))} / ${max}</span>`, ' mb-block');
    }
    case 'inlineSelect':
    case 'suggester': {
      const choices = options(field);
      const known = choices.some((choice) => choice.value === asText(value));
      const list = [...(known || !asText(value) ? [] : [{ value: asText(value), label: asText(value) }]), ...choices];
      return wrap(`<select class="mb-input mb-select"${off}><option value="">${escapeHtml(t('Choisir…'))}</option>${list.map((choice) => `<option value="${escapeHtml(choice.value)}"${choice.value === asText(value) ? ' selected' : ''}>${escapeHtml(choice.label)}</option>`).join('')}</select>`);
    }
    case 'select':
      return wrap(
        options(field)
          .map((choice) => `<button type="button" class="mb-option" data-mb-option="${escapeHtml(choice.value)}" aria-pressed="${choice.value === asText(value)}"${off}>${escapeHtml(choice.label)}</button>`)
          .join(''),
        ' mb-block',
      );
    case 'multiSelect': {
      const chosen = new Set(Array.isArray(value) ? value : asText(value) ? [asText(value)] : []);
      return wrap(
        options(field)
          .map((choice) => `<label class="mb-check"><input type="checkbox" data-mb-multi="${escapeHtml(choice.value)}"${chosen.has(choice.value) ? ' checked' : ''}${off}><span>${escapeHtml(choice.label)}</span></label>`)
          .join(''),
        ' mb-block',
      );
    }
    case 'date':
    case 'datePicker':
      return wrap(`<input class="mb-input mb-date" type="date" value="${escapeHtml(asText(value).slice(0, 10))}"${off}>`);
    case 'time':
      return wrap(`<input class="mb-input mb-time" type="time" value="${escapeHtml(asText(value).slice(0, 5))}"${off}>`);
    case 'list':
    case 'inlineList': {
      const items = Array.isArray(value) ? value : asText(value) ? [asText(value)] : [];
      const pills = items
        .map((item, index) => `<span class="mb-pill">${escapeHtml(item)}${writable ? `<button type="button" class="mb-pill-remove" data-mb-remove="${index}" aria-label="${escapeHtml(t('Retirer {name}', { name: item }))}">×</button>` : ''}</span>`)
        .join('');
      return wrap(`${pills}${writable ? `<input class="mb-input mb-list-add" type="text" placeholder="${placeholder || escapeHtml(t('Ajouter…'))}">` : ''}`, field.type === 'list' ? ' mb-block' : '');
    }
    default:
      return wrap(`<input class="mb-input mb-text-input" type="text" value="${escapeHtml(asText(value))}" placeholder="${placeholder}"${off}>`);
  }
}

/** HTML d'un bouton (bloc `meta-bind-button`). */
export function metaBindButtonHtml(yaml: string, writable: boolean, editable = false): string {
  const button = parseButton(yaml);
  const supported = button.actions.every((action) => action.type === 'updateMetadata' || action.type === 'open');
  const title = button.tooltip || (supported ? '' : t('Certaines actions de ce bouton ne sont pas prises en charge.'));
  return `<span class="mb-field mb-button-field" data-mb-button="${escapeHtml(encodeURIComponent(yaml))}"><button type="button" class="mb-button mb-style-${button.style}"${title ? ` title="${escapeHtml(title)}"` : ''}${writable || button.actions.every((action) => action.type === 'open') ? '' : ' disabled'}>${escapeHtml(button.label)}</button>${toolsHtml(editable)}</span>`;
}

export interface MetaBindWiring {
  /** Valeurs actuelles des propriétés (lues à chaque action). */
  values: () => ReadonlyMap<string, DocProperty>;
  /** Écrit une propriété. */
  apply: (write: MetaBindWrite & { element: HTMLElement }) => void;
  /** Copie le Markdown d'un composant. */
  copy: (markdown: string) => void;
  /** Ouvre le Markdown d'un composant (« Lecture et écriture ») ; absent : pas de bouton. */
  edit?: (element: HTMLElement) => void;
  /** Ouvre un lien d'un bouton (`[[Note]]` ou adresse web). */
  open: (link: string) => void;
}

const fieldOf = (element: Element) => {
  const box = element.closest<HTMLElement>('.mb-field');
  const raw = box?.dataset.mb;
  const field = raw ? parseMetaBind(decodeURIComponent(raw)) : null;
  return box && field?.kind === 'input' ? { box, field } : null;
};

/** Fait réagir les champs Meta Bind contenus dans `root` (une seule fois par élément). */
export function wireMetaBind(root: HTMLElement, wiring: MetaBindWiring): void {
  if ((root as HTMLElement & { mbWired?: boolean }).mbWired) return;
  (root as HTMLElement & { mbWired?: boolean }).mbWired = true;
  const current = (target: string | null) => propertyValue(boundValue(wiring.values(), target));
  /** Écrit la propriété liée et la valeur gardée dans le champ (lequel, parmi ses semblables, dans l'ordre du texte). */
  const writeField = (found: { box: HTMLElement; field: MetaBindInput }, value: MetaBindValue) => {
    // Une note intégrée (![[…]]) montre les champs d'une autre note : on ne les écrit pas d'ici.
    if (found.box.closest('.md-embed')) return;
    // Le composant d'une propriété (tableau des propriétés) : seule la propriété s'écrit, il n'a pas de texte à part.
    if (found.box.closest('.md-property')) {
      wiring.apply({ target: found.field.target, value, element: found.box });
      return;
    }
    const source = decodeURIComponent(found.box.dataset.mb ?? '');
    const same = [...root.querySelectorAll<HTMLElement>('.mb-field[data-mb]')].filter((element) => element.dataset.mb === found.box.dataset.mb && !element.closest('.md-embed, .md-property'));
    wiring.apply({ target: found.field.target, value, source, occurrence: Math.max(0, same.indexOf(found.box)), element: found.box });
  };
  const fieldCurrent = (field: MetaBindInput) => fieldValue(field, wiring.values());

  root.addEventListener('click', (event) => {
    const element = event.target as HTMLElement;
    const tool = element.closest<HTMLElement>('[data-mb-tool]');
    if (tool) {
      event.preventDefault();
      event.stopPropagation();
      const box = tool.closest<HTMLElement>('.mb-field')!;
      if (tool.dataset.mbTool === 'edit') wiring.edit?.(box);
      else wiring.copy(box.dataset.mbButton !== undefined ? `\`\`\`meta-bind-button\n${decodeURIComponent(box.dataset.mbButton)}\n\`\`\`` : `\`${decodeURIComponent(box.dataset.mb ?? '')}\``);
      return;
    }
    const buttonBox = element.closest<HTMLElement>('.mb-button-field');
    if (buttonBox && element.closest('button')) {
      event.preventDefault();
      event.stopPropagation();
      const button = parseButton(decodeURIComponent(buttonBox.dataset.mbButton ?? ''));
      for (const action of button.actions) {
        if (action.type === 'updateMetadata' && action.bindTarget) wiring.apply({ target: action.bindTarget, value: actionValue(action, current(action.bindTarget)), element: buttonBox });
        else if (action.type === 'open' && action.link) wiring.open(action.link);
      }
      return;
    }
    const found = fieldOf(element);
    if (!found) return;
    const { field, box } = found;
    // Rien de ce qui se passe dans un champ n'ouvre le bloc en Markdown, ni ne suit un lien.
    event.stopPropagation();
    if (element.closest('[data-mb-act="toggle"]:not([disabled])')) {
      const on = fieldCurrent(field) === true;
      writeField(found, !on);
      return;
    }
    const option = element.closest<HTMLElement>('[data-mb-option]:not([disabled])');
    if (option) {
      writeField(found, option.dataset.mbOption!);
      return;
    }
    const remove = element.closest<HTMLElement>('[data-mb-remove]');
    if (remove) {
      const list = fieldCurrent(field);
      const items = Array.isArray(list) ? list : asText(list) ? [asText(list)] : [];
      writeField(found, items.filter((_item, index) => index !== Number(remove.dataset.mbRemove)));
      return;
    }
    const bar = element.closest<HTMLElement>('.mb-progress:not([aria-disabled])');
    if (bar && box.contains(bar)) {
      const rect = bar.getBoundingClientRect();
      const min = Number(bar.dataset.min);
      const max = Number(bar.dataset.max);
      const step = Number(bar.dataset.step) || 1;
      const raw = min + ((event.clientX - rect.left) / Math.max(1, rect.width)) * (max - min);
      writeField(found, Math.min(max, Math.max(min, Math.round(raw / step) * step)));
    }
  });

  root.addEventListener('input', (event) => {
    const range = event.target as HTMLInputElement;
    if (range.classList?.contains('mb-range')) range.parentElement?.querySelector('.mb-range-value')?.replaceChildren(document.createTextNode(range.value));
  });

  root.addEventListener('change', (event) => {
    const element = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const found = fieldOf(element);
    if (!found) return;
    const { field, box } = found;
    if (element.classList.contains('mb-list-add')) return;
    if (element instanceof HTMLInputElement && element.dataset.mbMulti !== undefined) {
      writeField(found, [...box.querySelectorAll<HTMLInputElement>('input[data-mb-multi]')].filter((input) => input.checked).map((input) => input.dataset.mbMulti!));
      return;
    }
    if (field.type === 'number' || field.type === 'slider') {
      writeField(found, element.value === '' ? null : Number(element.value));
      return;
    }
    writeField(found, element.value);
  });

  root.addEventListener('keydown', (event) => {
    const input = event.target as HTMLInputElement;
    // Les touches tapées dans un champ ne vont pas à l'éditeur autour (raccourcis, saisie dans la note).
    if (input.closest?.('.mb-field')) event.stopPropagation();
    if (!input.classList?.contains('mb-list-add') || event.key !== 'Enter') {
      if (event.key === 'Enter' && input instanceof HTMLInputElement && input.closest('.mb-field')) input.blur();
      return;
    }
    event.preventDefault();
    const found = fieldOf(input);
    const value = input.value.trim();
    if (!found || !value) return;
    const list = fieldCurrent(found.field);
    const items = Array.isArray(list) ? list : asText(list) ? [asText(list)] : [];
    input.value = '';
    writeField(found, [...items, value]);
  });

  root.addEventListener('keydown', (event) => {
    const bar = event.target as HTMLElement;
    if (!bar.classList?.contains('mb-progress') || bar.hasAttribute('aria-disabled')) return;
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const found = fieldOf(bar);
    if (!found) return;
    const step = Number(bar.dataset.step) || 1;
    const next = Number(bar.getAttribute('aria-valuenow')) + (event.key === 'ArrowRight' ? step : -step);
    writeField(found, Math.min(Number(bar.dataset.max), Math.max(Number(bar.dataset.min), next)));
  });
}

/** Remplace, dans un HTML rendu, les champs Meta Bind (code en ligne `INPUT[…]`, blocs `meta-bind`) par leur affichage. */
export function finishMetaBind(box: HTMLElement, values: ReadonlyMap<string, DocProperty>, writable: boolean, editable = false): void {
  for (const code of box.querySelectorAll<HTMLElement>('code')) {
    if (code.closest('pre')) continue;
    const source = code.textContent ?? '';
    if (!/^(INPUT|VIEW)\[/.test(source.trim())) continue;
    code.outerHTML = metaBindHtml(source, values, writable, editable);
  }
  for (const block of box.querySelectorAll<HTMLElement>('.md-meta-bind')) {
    const source = decodeURIComponent(block.dataset.source ?? '');
    if (block.dataset.kind === 'button') block.innerHTML = metaBindButtonHtml(source, writable, editable);
    else block.innerHTML = source.split('\n').filter((line) => line.trim()).map((line) => `<div class="mb-line">${metaBindHtml(line, values, writable, editable)}</div>`).join('');
  }
}
