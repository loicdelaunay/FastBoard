/**
 * Étapes d'outils de l'assistant (« Lecture de CLÉ-12 », « Recherche « … » ») : le serveur les nomme en français, le
 * panneau les traduit ici (voir `translateAiStep`). Table à part : ses modèles très généraux ne doivent pas toucher aux
 * messages d'erreur. Module sans dépendance : le test des traductions le charge pour vérifier chaque outil.
 */
const STEP_EXACT: Record<string, string> = {
  'Liste des tableaux blancs': 'Listing whiteboards',
  'Lecture d’un tableau blanc': 'Reading a whiteboard',
  'Dessin sur un tableau blanc': 'Drawing on a whiteboard',
  'Modification d’un élément': 'Editing an element',
  'Suppression d’éléments': 'Deleting elements',
  'Liste des espaces de documentation': 'Listing documentation spaces',
  'Arbre de l’espace': 'Space tree',
  'Modification d’une procédure de test': 'Editing a test procedure',
  'Modification d’une campagne de test': 'Editing a test campaign',
  'Liste des procédures de test': 'Listing test procedures',
  'Lecture d’une procédure de test': 'Reading a test procedure',
  'Lecture des campagnes de test': 'Reading test campaigns',
  'Lecture des résultats d’une exécution': 'Reading the results of a run',
  'Liste des projets': 'Listing projects',
  'Lecture du projet': 'Reading the project',
  'Liste des tickets': 'Listing tickets',
  'Mise à jour d’une ligne d’avancement': 'Updating a progress line',
  'Liste des images': 'Listing images',
  'Lecture d’une image': 'Reading an image',
  'Regarde une zone du tableau': 'Looking at an area of the board',
  'Regarde le tableau': 'Looking at the board',
};

/** Du plus précis au plus général : « Recherche « x » dans la documentation » avant « Recherche « x » ». */
const STEP_PATTERNS: Array<[RegExp, (match: RegExpExecArray) => string]> = [
  [/^Recherche de tableaux « (.*) »$/s, (m) => `Searching whiteboards “${m[1]}”`],
  [/^Recherche de tests « (.*) »$/s, (m) => `Searching tests “${m[1]}”`],
  [/^Recherche sémantique « (.*) »$/s, (m) => `Semantic search “${m[1]}”`],
  [/^Recherche « (.*) » dans la documentation$/s, (m) => `Searching “${m[1]}” in the documentation`],
  [/^Recherche « (.*) »$/s, (m) => `Searching “${m[1]}”`],
  [/^Ajout de (\d*) ?post-it$/, (m) => (m[1] ? `Adding ${m[1]} sticky notes` : 'Adding sticky notes')],
  [/^Création du tableau « (.*) »$/s, (m) => `Creating the whiteboard “${m[1]}”`],
  [/^Création de l’image « (.*) »$/s, (m) => `Creating the image “${m[1]}”`],
  [/^Création de la campagne « (.*) »$/s, (m) => `Creating the campaign “${m[1]}”`],
  [/^Rédaction de la procédure « (.*) »$/s, (m) => `Writing the procedure “${m[1]}”`],
  [/^Création de « (.*) »$/s, (m) => `Creating “${m[1]}”`],
  [/^Vue d’ensemble de « (.*) »$/s, (m) => `Overview of “${m[1]}”`],
  [/^Images intégrées de (.+)$/s, (m) => `Embedded images of ${m[1]}`],
  [/^Lecture de (.+)$/s, (m) => `Reading ${m[1]}`],
  [/^Modification de (.+)$/s, (m) => `Editing ${m[1]}`],
  [/^Réécriture de (.+)$/s, (m) => `Rewriting ${m[1]}`],
  [/^Déplacement de (.+)$/s, (m) => `Moving ${m[1]}`],
  [/^Commentaire sur (.+)$/s, (m) => `Comment on ${m[1]}`],
  [/^Ligne d’avancement sur (.+)$/s, (m) => `Progress line on ${m[1]}`],
  [/^Dépendance (.+) → (.+)$/s, (m) => `Dependency ${m[1]} → ${m[2]}`],
];

/** Traduction anglaise d'une étape d'outil, ou `null` si elle n'est pas connue. */
export function englishAiStep(label: string): string | null {
  const exact = STEP_EXACT[label];
  if (exact) {
    return exact;
  }
  for (const [pattern, build] of STEP_PATTERNS) {
    const match = pattern.exec(label);
    if (match) {
      return build(match);
    }
  }
  return null;
}
