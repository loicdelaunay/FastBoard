import { t } from '@/i18n';

/** Composants Meta Bind proposés par « Insérer → Composant » et le dialogue qui les compose. */
export type ComponentKind =
  | 'toggle'
  | 'text'
  | 'textArea'
  | 'number'
  | 'slider'
  | 'progressBar'
  | 'inlineSelect'
  | 'select'
  | 'multiSelect'
  | 'date'
  | 'time'
  | 'inlineList'
  | 'view'
  | 'button';

export interface ComponentType {
  id: ComponentKind;
  label: string;
  icon: string;
  hint: string;
}

export function componentTypes(): ComponentType[] {
  return [
    { id: 'toggle', label: t('Interrupteur'), icon: 'pi pi-power-off', hint: t('Oui ou non (case à cocher).') },
    { id: 'text', label: t('Texte'), icon: 'pi pi-pencil', hint: t('Une ligne de texte.') },
    { id: 'textArea', label: t('Zone de texte'), icon: 'pi pi-align-left', hint: t('Un texte sur plusieurs lignes.') },
    { id: 'number', label: t('Nombre'), icon: 'pi pi-hashtag', hint: t('Une valeur numérique.') },
    { id: 'slider', label: t('Curseur'), icon: 'pi pi-sliders-h', hint: t('Un nombre entre un minimum et un maximum.') },
    { id: 'progressBar', label: t('Barre de progression'), icon: 'pi pi-chart-bar', hint: t('Un avancement, réglé d’un clic sur la barre.') },
    { id: 'inlineSelect', label: t('Liste déroulante'), icon: 'pi pi-chevron-circle-down', hint: t('Une valeur parmi des options.') },
    { id: 'select', label: t('Choix unique'), icon: 'pi pi-list', hint: t('Des boutons, un seul choisi.') },
    { id: 'multiSelect', label: t('Choix multiple'), icon: 'pi pi-check-square', hint: t('Plusieurs options cochées : une liste.') },
    { id: 'date', label: t('Date'), icon: 'pi pi-calendar', hint: t('Une date, avec un calendrier.') },
    { id: 'time', label: t('Heure'), icon: 'pi pi-clock', hint: t('Une heure.') },
    { id: 'inlineList', label: t('Liste'), icon: 'pi pi-tags', hint: t('Des éléments ajoutés ou retirés.') },
    { id: 'view', label: t('Affichage calculé'), icon: 'pi pi-calculator', hint: t('Une valeur calculée d’après les propriétés.') },
    { id: 'button', label: t('Bouton'), icon: 'pi pi-play', hint: t('Change une propriété ou ouvre un lien au clic.') },
  ];
}
