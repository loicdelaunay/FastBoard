/** Textes ajoutés en 2.47.1 : composants et numéros de ligne. */
export const enV74: Record<string, string> = {
  'Composant ajouté sur une ligne qui ne contient que des espaces : les espaces sont retirés (quatre espaces en début de ligne en faisaient un bloc de code).':
    'Component added on a line containing only spaces: the spaces are removed (four leading spaces turned it into a code block).',
  'Numéros de ligne en « Lecture et écriture » : ils ne glissent plus d’une ligne après un bloc de propriétés, dont la marge échappait à la mesure de l’éditeur ; en Lecture, une note avec des propriétés est de nouveau numérotée bloc par bloc, et le numéro se centre sur un composant en tête de ligne.':
    'Line numbers in “Read & write”: they no longer slip by one line after a properties block, whose margin escaped the editor’s measurement; in Read, a note with properties is numbered block by block again, and the number centres on a component at the start of a line.',
  'Composants plus compacts (marges et hauteurs réduites), sans ligne vide en trop après un composant en bloc.':
    'More compact components (smaller margins and heights), without an extra empty line after a block component.',
};
