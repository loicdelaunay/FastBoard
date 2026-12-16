/**
 * Version de l'application et journal des modifications affiché sous le nom de l'application.
 *
 * À chaque modification importante : incrémenter `APP_VERSION` (et `version` dans package.json, vérifié par un test),
 * puis ajouter une entrée en tête de `CHANGELOG`. Les textes sont en français (clés de traduction) : ajouter leur
 * traduction anglaise dans `src/i18n/en.c.ts`. Voir AGENTS.md.
 */

export const APP_VERSION = '2.76.0';

export type ChangeCategory = 'Nouveauté' | 'Amélioration' | 'Correction' | 'Sécurité';

export const CHANGE_CATEGORIES: Record<ChangeCategory, { icon: string; severity: 'success' | 'info' | 'warn' | 'danger' }> = {
  Nouveauté: { icon: 'pi pi-sparkles', severity: 'success' },
  Amélioration: { icon: 'pi pi-arrow-up-right', severity: 'info' },
  Correction: { icon: 'pi pi-wrench', severity: 'warn' },
  Sécurité: { icon: 'pi pi-shield', severity: 'danger' },
};

export interface ChangelogRelease {
  version: string;
  /** Date de publication, `YYYY-MM-DD`. */
  date: string;
  changes: Array<{ category: ChangeCategory; text: string }>;
}

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: '2.76.0',
    date: '2026-12-16',
    changes: [
      {
        category: 'Amélioration',
        text: 'Dans les notes, les descriptions de tickets et les commentaires, Ctrl + K ouvre la recherche globale et Ctrl + Alt + K insère un lien.',
      },
    ],
  },
  {
    version: '2.75.0',
    date: '2026-12-15',
    changes: [
      {
        category: 'Amélioration',
        text: "Assistant IA : il répond dans la langue de votre message, et dans celle de FastBoard quand le message ne permet pas de la deviner.",
      },
      {
        category: 'Amélioration',
        text: "Assistant IA : sa réflexion (« Réflexion du modèle ») est rédigée dans la langue de FastBoard, et le nom de ses étapes suit la langue de l’interface.",
      },
    ],
  },
  {
    version: '2.74.0',
    date: '2026-12-15',
    changes: [
      { category: 'Nouveauté', text: "Tests : un sélecteur visuel choisit le document d’une exigence — espace et note, version étiquetée (ou latest), puis chapitres, balises et blocs cliqués dans le rendu de la note (Maj + clic pour une plage de lignes) ; une exigence se modifie de la même façon." },
      { category: 'Amélioration', text: "Tests : la bascule Lecture / Édition d’une procédure passe dans la barre des onglets, à droite de Procédures et Campagnes." },
      { category: 'Amélioration', text: "Assistant IA : les éléments du contexte portent la pastille et la couleur de leur module (projets et tickets, documentation, tableaux blancs, tests)." },
    ],
  },
  {
    version: '2.73.0',
    date: '2026-12-15',
    changes: [
      { category: 'Nouveauté', text: "Documentation : « Vue couverture » dans le menu ⋯ d’une note montre quelles procédures de test couvrent chaque zone (couleur de leur dernier passage, étiquette visée), la part des lignes couvertes et les zones introuvables ; un clic ouvre la procédure." },
    ],
  },
  {
    version: '2.72.0',
    date: '2026-12-15',
    changes: [
      { category: 'Nouveauté', text: "Tests : une exigence peut viser une note de la documentation à une version étiquetée, entière ou par zones : spec:v1:l10-15,#Chapitre,<id> (lignes, chapitre Markdown, balise HTML) ; la note montre les procédures qui la couvrent." },
      { category: 'Nouveauté', text: "Tests : pièces jointes dans les procédures (PDF, tableur, jeu de données…), à citer avec @ dans l’objectif, les chapitres et les items." },
      { category: 'Nouveauté', text: "Assistant IA : il connaît la procédure ou la campagne ouverte, modifie les procédures (chapitres, items, exigences) et crée ou modifie les campagnes, chaque modification pouvant s’annuler." },
      { category: 'Amélioration', text: "Tests : un item a ses propres images et GIF pour l’action et pour le résultat attendu." },
      { category: 'Amélioration', text: "Documentation : une version étiquetée ouverte depuis une exigence ou une citation surligne les lignes visées." },
      { category: 'Amélioration', text: "Tests : réglages de l’espace pour autoriser latest (la dernière version d’une note, non par défaut) et pour retirer le bouton « Créer un ticket » des exécutions." },
    ],
  },
  {
    version: '2.71.0',
    date: '2026-12-15',
    changes: [
      { category: 'Nouveauté', text: "Assistant IA, avec « Autoriser les modifications » : il range les images intégrées en base64 d’une note (export Markdown de Google Docs ou de Word) comme de vraies images de l’espace avant de la remanier, et crée des images pour les notes : schéma qu’il dessine, ou copie d’une capture d’un ticket, d’une note ou d’un tableau." },
      { category: 'Amélioration', text: "Documentation : l’import d’un fichier Markdown range ses images intégrées en base64 dans le dossier des images, et le menu ⋯ d’une note qui en contient propose « Extraire les images intégrées »." },
    ],
  },
  {
    version: '2.70.0',
    date: '2026-12-14',
    changes: [
      { category: 'Nouveauté', text: "Export PDF depuis les menus ⋯ et le clic droit : une note de la documentation ou une procédure de test donne un PDF A4, mis en page comme à l’écran (titres, tableaux, code, images et annotations), sans couper un paragraphe ou un item entre deux pages ; un tableau blanc ouvre sa fenêtre d’export directement sur le PDF." },
      { category: 'Correction', text: "HTTPS : le certificat auto-signé généré par FastBoard pouvait, rarement, être refusé au chargement (numéro de série mal encodé) ; il est désormais toujours valide." },
    ],
  },
  {
    version: '2.69.0',
    date: '2026-12-14',
    changes: [
      { category: 'Nouveauté', text: "Documentation : le menu ⋯ de l’arbre masque le dossier des images et celui des pièces jointes (selon le réglage de l’espace), et tout autre dossier ajouté par son nom ou son chemin ; clic droit sur un dossier, « Masquer dans l’arbre »." },
    ],
  },
  {
    version: '2.68.0',
    date: '2026-12-13',
    changes: [
      { category: 'Amélioration', text: "L’onglet du navigateur porte le nom de ce qu’on regarde : ticket, note, tableau blanc, procédure de test, campagne ou espace, puis le nom de l’application, pour retrouver vite le bon onglet." },
      { category: 'Nouveauté', text: "Apparence : option « Rond de couleur selon le type d’élément », par compte : un rond bleu (projets et tickets), vert (documentation), orange (tableaux blancs) ou violet (tests) devant le nom de l’onglet et sur son icône." },
    ],
  },
  {
    version: '2.67.0',
    date: '2026-12-13',
    changes: [
      { category: 'Nouveauté', text: "Nouvel onglet « Tests » (après Tableaux blancs) : des espaces de procédures de test, avec membres, groupes, dossiers, corbeille, favoris et modèles, activable dans l’administration (Tests)." },
      { category: 'Nouveauté', text: "Éditeur de procédures : objectif, prérequis, chapitres et items (action à faire, résultat attendu), encarts Info, Astuce, Attention et notes de rédaction visibles seulement en édition ; plusieurs personnes y écrivent en même temps, item par item." },
      { category: 'Nouveauté', text: "Images, GIF et courtes vidéos dans les items (envoi, glisser-déposer ou collage), annotées sans toucher à l’original : flèches, cadres, ellipses, surlignage, floutage, numéros, texte et dessin à main levée." },
      { category: 'Nouveauté', text: "Campagnes de test : procédures à passer pour une version, testeurs assignés, avancement en direct et lien avec une livraison d’un projet ; l’exécution se passe item par item au clavier (1 Réussi, 2 Échoué, 3 Bloqué, 4 Non applicable), avec constat et captures." },
      { category: 'Nouveauté', text: "Depuis un item échoué, « Créer un ticket » prérempli (étapes, attendu, constat, captures) et lié à l’exécution ; une procédure couvre des tickets (exigences), qui montrent leurs tests et le dernier résultat." },
      { category: 'Nouveauté', text: "Procédures citées avec « @ » dans les notes, tickets, tableaux blancs et autres procédures (jusqu’à un item précis), avec leurs liens et rétroliens, dans la recherche Ctrl K et dans la vue en graphe." },
      { category: 'Nouveauté', text: "Tests : historique des versions et étiquettes, commentaires en fil sur un item avec mentions, réactions, étiquettes d’espace (lecture seule, téléchargement, nouvel espace) et copie hors ligne d’un espace." },
      { category: 'Nouveauté', text: "Export d’un espace de tests ou d’une procédure en .zip (JSON lisible, images et Markdown), réimportable dans un espace, un dossier ou un nouvel espace." },
      { category: 'Nouveauté', text: "Assistant IA : il lit les procédures, les campagnes et les résultats des exécutions, et rédige une procédure de test à partir d’une note, d’un ticket ou d’une demande." },
    ],
  },
  {
    version: '2.66.0',
    date: '2026-12-08',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : le bouton « A » de la barre de sélection ouvre une barre de mise en forme du texte des formes, textes, post-it et cartes mentales : police, taille, gras, italique, souligné, barré, couleur (palette ou couleur libre) et alignement.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : raccourcis de mise en forme, sur la sélection ou pendant l’écriture : Ctrl B gras, Ctrl I italique, Ctrl U souligné, Ctrl Maj X barré, Ctrl Maj > et < pour la taille, Ctrl \\ pour tout retirer.' },
      { category: 'Amélioration', text: 'Un rétrolien ouvre à l’endroit qui cite : la note sur ses lignes surlignées (indiquées dans la liste, « l. 12 »), le tableau blanc cadré sur le Fast Element qui montre la note, le ticket ou le tableau.' },
    ],
  },
  {
    version: '2.65.0',
    date: '2026-12-08',
    changes: [
      { category: 'Nouveauté', text: 'Clic molette ou Ctrl clic ouvrent dans un autre onglet du navigateur les liens et rétroliens d’un tableau blanc, le bouton d’ouverture d’un tableau cité dans une note et les mentions de tableaux, tickets, personnes et projets.' },
      { category: 'Correction', text: 'Tableaux blancs : écrire dans un élément importé (une bulle draw.io, par exemple) garde sa police, sa taille et son gras, et l’élément ne change plus de taille quand le texte y tient.' },
      { category: 'Correction', text: 'Aperçu d’un tableau cité dans une note : le texte des éléments importés s’affiche en entier, avec son gras et ses couleurs, même dans une petite bulle.' },
    ],
  },
  {
    version: '2.64.0',
    date: '2026-12-08',
    changes: [{ category: 'Nouveauté', text: 'Tableaux blancs : un tableau ou une sélection s’exporte aussi en D2 (clic droit, barre de sélection ou fenêtre d’export), comme en Mermaid : formes, sections imbriquées, liens et couleurs du tableau, à copier ou à télécharger en .d2.' }],
  },
  {
    version: '2.63.1',
    date: '2026-12-08',
    changes: [{ category: 'Amélioration', text: 'Mises à jour : quand le serveur passe à une nouvelle version de FastBoard, le message « Mise à jour requise » ne se refuse plus (le bouton « Plus tard » disparaît) et reste affiché jusqu’à la mise à jour de la page.' }],
  },
  {
    version: '2.63.0',
    date: '2026-12-08',
    changes: [{ category: 'Nouveauté', text: 'Tableaux blancs : en étiquetant une version, « Garder aussi une image du tableau » garde avec son état une image autonome du tableau tel qu’il est dessiné, en SVG (net à tout zoom, par défaut) ou en WebP, au cas où une version future de FastBoard ne le dessinerait plus de la même façon. Elle se voit, s’ouvre et se télécharge depuis l’historique, et « Garder une image » l’ajoute à une version déjà étiquetée.' }],
  },
  {
    version: '2.62.0',
    date: '2026-12-06',
    changes: [{ category: 'Nouveauté', text: 'Tableaux blancs : sur une copie de modèle, « Appliquer les changements du modèle » (à gauche de « Revenir au modèle à jour ») reprend ce qui a changé dans le modèle en gardant les retouches faites à la main sur la copie. Quand le modèle et la copie ont changé la même chose, une fenêtre montre chaque différence et vous choisissez laquelle garder.' }],
  },
  {
    version: '2.61.0',
    date: '2026-12-05',
    changes: [
      { category: 'Nouveauté', text: 'Administration → Authentification : nouveau réglage « Création des comptes ». « Non » (par défaut) : un administrateur crée les comptes ; « LDAP seulement » : les personnes de l’annuaire reçoivent un compte à leur première connexion ; « Inscription ouverte » : chacun crée son compte depuis la page de connexion, avec le rôle choisi et, au besoin, des domaines d’adresse e-mail imposés.' },
      { category: 'Amélioration', text: 'Un site qui utilisait déjà la connexion LDAP garde la création des comptes à la première connexion (« LDAP seulement »).' },
    ],
  },
  {
    version: '2.60.0',
    date: '2026-12-04',
    changes: [
      { category: 'Amélioration', text: 'Documentation : le filtre de l’arbre garde les dossiers ; un dossier dont le nom correspond s’affiche avec tous ses fichiers, et les résultats restent rangés dans leurs dossiers. Le menu ⋯ à droite du champ règle son fonctionnement (filtrer aussi les dossiers, garder l’arborescence ou une liste à plat).' },
    ],
  },
  {
    version: '2.59.0',
    date: '2026-12-03',
    changes: [
      { category: 'Nouveauté', text: 'Kanban : ajoutez vos propres colonnes dans les réglages du projet (jusqu’à 12) ; elles se renomment, se recolorent, se déplacent et se suppriment une fois vides.' },
      { category: 'Nouveauté', text: 'Thèmes : décrivez l’ambiance voulue et l’IA crée le thème, ou retouche celui en cours d’édition ; vous voyez l’aperçu et ajustez avant d’enregistrer.' },
      { category: 'Nouveauté', text: 'Pièces jointes dans les commentaires des tickets et des notes : bouton trombone, glisser-déposer ou capture collée ; une image s’affiche, un autre fichier s’ouvre d’un clic.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : glissez un tableau vers un autre dossier de l’arbre, y compris depuis vos tableaux personnels.' },
      { category: 'Nouveauté', text: 'Documentation : réordonnez les onglets ouverts en les faisant glisser.' },
      { category: 'Amélioration', text: 'Aperçus de tableaux blancs dans les notes et les tickets : on s’y déplace en glissant et on zoome à la souris ; seul le petit bouton en haut à droite ouvre le tableau, et la carte prend la hauteur du dessin.' },
      { category: 'Amélioration', text: 'Commentaires : les réactions emoji se placent sur la ligne de Répondre, Modifier et Supprimer.' },
      { category: 'Amélioration', text: 'Thèmes : avec une teinte personnalisée des surfaces, les bordures ont leur propre couleur, à côté de celle des fonds.' },
      { category: 'Amélioration', text: 'Documentation : avec les numéros de ligne affichés, la flèche qui replie une section reste facile à atteindre dans la marge.' },
      { category: 'Correction', text: 'Thèmes : choisir dans l’onglet Partagés un thème que vous avez déjà ne le recopie plus en double.' },
      { category: 'Correction', text: 'Thèmes : une « autre police installée » s’applique bien aux titres et au texte des notes.' },
      { category: 'Correction', text: 'Documentation : en Lecture et écriture, taper dans une cellule d’un long tableau ne fait plus sauter la page.' },
    ],
  },
  {
    version: '2.58.0',
    date: '2026-12-03',
    changes: [
      { category: 'Amélioration', text: 'Kanban : un clic sur une pastille de réaction d’une carte ajoute la vôtre (+1) ou la retire, sans ouvrir le ticket.' },
      { category: 'Correction', text: 'Tableaux blancs : une petite forme (ellipse, losange, triangle…) ne grandit plus à chaque édition de son texte ; elle s’agrandit une seule fois, juste assez pour le contenir.' },
    ],
  },
  {
    version: '2.57.0',
    date: '2026-12-02',
    changes: [{ category: 'Nouveauté', text: 'Réactions emoji aussi sur les commentaires : sous chaque commentaire d’un ticket et dans les fils de commentaires des notes, un clic ajoute ou retire la sienne, et tout le monde les voit en direct.' }],
  },
  {
    version: '2.56.0',
    date: '2026-12-02',
    changes: [
      { category: 'Amélioration', text: 'Les réactions emoji d’un ticket s’affichent sur sa carte du Kanban, avec leur nombre et, au survol, qui a réagi.' },
      { category: 'Correction', text: 'Kanban : toutes les cartes ont la même largeur, même dans une colonne assez remplie pour défiler ou avec un long contenu.' },
    ],
  },
  {
    version: '2.55.0',
    date: '2026-12-02',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Vue en graphe, comme dans Obsidian : clic droit sur une note, un ticket, un tableau blanc ou un espace (documentation, tableaux, projet) → « Vue en graphe ». Les éléments et leurs liens (liens entre notes, mentions, Fast Elements, sous-tickets, dépendances) se dessinent et s’organisent seuls ; on zoome, on déplace, on filtre, on cherche, un clic ouvre l’élément et un clic droit recentre le graphe sur lui.',
      },
    ],
  },
  {
    version: '2.54.0',
    date: '2026-12-02',
    changes: [
      { category: 'Nouveauté', text: 'Réactions emoji sur les tickets (sous la description), les notes de la documentation (barre en bas à droite) et les tableaux blancs (en-tête) : un clic ajoute ou retire la sienne, le survol dit qui a réagi, et tout le monde les voit en direct.' },
    ],
  },
  {
    version: '2.53.0',
    date: '2026-12-02',
    changes: [
      { category: 'Nouveauté', text: 'Tickets : leurs rétroliens et leurs liens en bas à droite de la fenêtre, comme dans la documentation (notes, tickets et tableaux qui les citent, et ce qu’ils citent).' },
      { category: 'Nouveauté', text: 'Tableaux blancs : Ctrl F cherche dans les textes du tableau (formes, post-it, liens, sections, tableaux…) et Ctrl H remplace, un résultat ou tous.' },
    ],
  },
  {
    version: '2.52.0',
    date: '2026-12-02',
    changes: [
      { category: 'Nouveauté', text: 'Aperçu des vidéos : une vidéo jointe à un ticket (description, commentaires) ou à une note s’affiche dans un lecteur, et on peut avancer dedans.' },
      { category: 'Amélioration', text: 'Fenêtre d’un ticket : bouton « Copier l’identifiant » à côté de « Copier le lien ».' },
      { category: 'Correction', text: 'Onglets de la documentation sans barre de défilement verticale, et kanban qui revient complètement à gauche (plus de rebond).' },
    ],
  },
  {
    version: '2.51.0',
    date: '2026-12-02',
    changes: [
      { category: 'Correction', text: 'Import draw.io réparé : un diagramme contenant un lien réduit à un point faisait échouer tout l’import.' },
      { category: 'Amélioration', text: 'Diagrammes draw.io importés à l’identique : couleurs exactes, épaisseurs et pointillés, bulles, rotations et miroirs, texte mis en forme (gras, tailles, couleurs, liens), alignements et ordre d’empilement ; le texte caché de draw.io n’apparaît plus.' },
    ],
  },
  {
    version: '2.50.0',
    date: '2026-11-30',
    changes: [{ category: 'Nouveauté', text: 'Commentaires des tickets en Markdown comme la description : même éditeur avec sa barre d’outils, même rendu que la documentation (surlignage, listes, tableaux, code, formules), et images collées, glissées ou choisies, jointes au ticket.' }],
  },
  {
    version: '2.49.1',
    date: '2026-11-30',
    changes: [{ category: 'Correction', text: 'Description des tickets en édition : un seul cadre autour de la barre d’outils et du texte, au lieu d’un second contour autour du champ.' }],
  },
  {
    version: '2.49.0',
    date: '2026-11-30',
    changes: [{ category: 'Nouveauté', text: 'Une propriété peut s’afficher par un composant (curseur, interrupteur, liste déroulante, choix multiple, barre de progression, date…) : choisissez-le dans la liste des types, ou « Ajouter un composant » crée le nom et la valeur avec lui. Il s’écrit en commentaire sur la ligne de la propriété, qu’Obsidian ignore.' }],
  },
  {
    version: '2.48.0',
    date: '2026-11-30',
    changes: [{ category: 'Amélioration', text: 'Description des tickets rendue comme les notes de la documentation : syntaxe d’Obsidian (encadrés, surlignage, étiquettes, notes de bas de page), propriétés en tête, titres repliables, langage des blocs de code et même typographie.' }],
  },
  {
    version: '2.47.1',
    date: '2026-11-30',
    changes: [
      { category: 'Correction', text: 'Composant ajouté sur une ligne qui ne contient que des espaces : les espaces sont retirés (quatre espaces en début de ligne en faisaient un bloc de code).' },
      { category: 'Correction', text: 'Numéros de ligne en « Lecture et écriture » : ils ne glissent plus d’une ligne après un bloc de propriétés, dont la marge échappait à la mesure de l’éditeur ; en Lecture, une note avec des propriétés est de nouveau numérotée bloc par bloc, et le numéro se centre sur un composant en tête de ligne.' },
      { category: 'Amélioration', text: 'Composants plus compacts (marges et hauteurs réduites), sans ligne vide en trop après un composant en bloc.' },
    ],
  },
  {
    version: '2.47.0',
    date: '2026-11-30',
    changes: [
      { category: 'Nouveauté', text: 'Propriétés : un format demandé (YYYY-MM, YYYY-MM-DD, DD/MM/YYYY, DD/MM/YYYY HH:mm, HH:mm…) affiche le sélecteur qui va avec (mois, date, date et heure, heure), et la valeur choisie est écrite dans ce même format ; vidé, le champ redevient un gabarit à remplir. Nouveau type Heure.' },
      { category: 'Nouveauté', text: 'Composants Meta Bind : la valeur choisie est aussi écrite dans le Markdown du composant (defaultValue), qui l’emporte quand on le copie ou le réutilise dans une autre note ; un composant sans propriété garde ainsi sa valeur.' },
      { category: 'Amélioration', text: 'Au survol d’un composant, « Copier le composant » (son Markdown, valeur comprise) et, en « Lecture et écriture », « Modifier le Markdown », comme pour le bloc de propriétés.' },
    ],
  },
  {
    version: '2.46.1',
    date: '2026-11-30',
    changes: [{ category: 'Correction', text: 'Numéros de ligne centrés sur la ligne de texte qu’ils désignent : en « Lecture et écriture », ils étaient trop hauts (de quelques pixels sur une ligne normale, davantage face à un titre, un tableau ou un bloc de code), et légèrement décalés en Lecture face aux titres et aux citations.' }],
  },
  {
    version: '2.46.0',
    date: '2026-11-30',
    changes: [
      { category: 'Nouveauté', text: 'Champs liés aux propriétés, comme le module Meta Bind d’Obsidian (même syntaxe) : `INPUT[toggle:fait]`, curseur, liste déroulante, choix unique ou multiple, nombre, texte, date, heure, liste, barre de progression… lisent et modifient les propriétés --- de la note, en Lecture comme en Lecture et écriture.' },
      { category: 'Nouveauté', text: 'Valeurs calculées d’après les propriétés avec `VIEW[…]` (par exemple prix × quantité, ou un texte avec `[text]`), et boutons `meta-bind-button` qui changent une propriété (par exemple « x + 1 ») ou ouvrent une note ou une adresse.' },
      { category: 'Nouveauté', text: 'Clic droit → Insérer → Composant (et « / Composant ») : un dialogue compose chaque élément sans écrire sa syntaxe (propriété liée, options, minimum et maximum, calcul, action du bouton), avec un aperçu manipulable ; la propriété manquante est ajoutée à la note.' },
    ],
  },
  {
    version: '2.45.1',
    date: '2026-11-30',
    changes: [
      { category: 'Correction', text: 'Thème sombre : les couleurs propres au thème sombre de plusieurs pastilles (rôle admin, espace gardé hors ligne, rappel d’avancement, étiquettes de l’historique, changements de la frise des tableaux) s’appliquent enfin, et ne teintent plus le texte de toute la page.' },
      { category: 'Correction', text: 'Thème sombre : l’espace gagné ou perdu affiché à l’import d’un PDF est désormais bien lisible.' },
      { category: 'Correction', text: 'Le mode de lecture « Toute la largeur » réduit bien les marges de la note, et plus celles de toute la page.' },
      { category: 'Amélioration', text: 'La vue d’une pièce jointe qui ne s’affiche pas dans la page place son message en haut, sous le nom du fichier.' },
    ],
  },
  {
    version: '2.45.0',
    date: '2026-11-30',
    changes: [
      { category: 'Nouveauté', text: 'Propriétés éditables comme dans Obsidian en « Lecture et écriture » : nom et valeur modifiables sur place, case à cocher, sélecteur de date, de date et heure et de mois, étoiles cliquables, étiquettes et listes ajoutées ou retirées, type à choisir, propriété ajoutée ou supprimée ; seules ses lignes YAML sont réécrites.' },
      { category: 'Nouveauté', text: 'Plusieurs blocs de propriétés dans une même note : en plus de celui de tête, un bloc « --- » placé plus bas (après une ligne vide, avec seulement des lignes « clé: valeur ») s’affiche lui aussi en tableau, sans devenir un titre du sommaire.' },
      { category: 'Sécurité', text: 'Tests de sécurité de l’assistant IA et de la recherche sémantique : aucun outil, aucun contexte ni aucune recherche par le sens ne rend, à la personne ou au modèle, ce qui est hors de ses droits, même juste après un retrait d’accès ou un déplacement.' },
    ],
  },
  {
    version: '2.44.0',
    date: '2026-11-30',
    changes: [
      { category: 'Nouveauté', text: 'Pièces jointes dans la documentation : un PDF, un tableur, une archive ou tout autre fichier glissé ou collé dans une note est rangé dans un dossier « Attachments » à côté d’elle et lié à la note ; il s’ouvre dans un onglet, où un PDF se lit directement.' },
      { category: 'Nouveauté', text: 'PDF glissé dans une note : FastBoard propose de l’enregistrer optimisé, chaque page convertie en image WebP rangée avec les images, en affichant l’espace gagné ; on peut aussi annuler ou continuer en PDF.' },
      { category: 'Amélioration', text: 'Le dossier des pièces jointes se règle pour tout le site dans Administration → Documentation, et chaque espace peut choisir le sien dans ses réglages, comme celui des images.' },
      { category: 'Amélioration', text: 'Les pièces jointes entrent aussi par l’import d’un ZIP ou d’un coffre Obsidian, par « Actualiser depuis le disque », dans les étiquettes d’espace et dans les espaces gardés hors ligne ; le site web d’un espace les propose au téléchargement.' },
    ],
  },
  {
    version: '2.43.0',
    date: '2026-11-30',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Propriétés des notes comme Obsidian : un bloc YAML entre deux lignes « --- » en tête de note s’affiche en tableau repliable, chaque valeur avec son type (texte, liste, nombre, case à cocher, date, date et heure), et les propriétés réservées tags, aliases et cssclasses.',
      },
      { category: 'Nouveauté', text: 'Types en plus : mois (2026-11), note sur un barème en étoiles (4/5, ou /5 à remplir), adresse web et lien vers une note ([[Note]]) cliquables.' },
      { category: 'Amélioration', text: 'Dans l’éditeur, le bloc de propriétés se distingue du texte, ses clés et ses valeurs se complètent, et « / Propriétés » l’ajoute en tête de note ; il s’affiche aussi sans la syntaxe d’Obsidian activée.' },
    ],
  },
  {
    version: '2.42.0',
    date: '2026-11-27',
    changes: [
      { category: 'Nouveauté', text: 'Accueil : un onglet « Mon tableau » montre les tickets qui vous sont assignés dans tous vos projets, avec les vues d’un projet (Analyseur, Liste, Kanban, Gantt, Activités) ; un ticket s’y ouvre et se modifie selon les droits de son projet.' },
      { category: 'Nouveauté', text: 'Filtres des tickets : l’adresse de la page reprend les filtres en cours ; copiez-la pour envoyer à quelqu’un la même vue filtrée.' },
      { category: 'Nouveauté', text: 'Filtres enregistrés : gardez vos filtres pour les retrouver d’un clic, ou partagez-les avec tout le projet, avec votre nom et une description.' },
      { category: 'Nouveauté', text: 'Accueil personnalisable : bouton « Personnaliser » pour choisir ses blocs, les ranger, régler leur largeur, leur hauteur et ce que chacun montre.' },
      { category: 'Nouveauté', text: 'Blocs de suivi à ajouter à l’Accueil, comme un tableau de bord : mes tickets par statut, en retard, échéances à venir, suivi d’un projet, livraisons en cours, filtre enregistré et activité récente.' },
      { category: 'Amélioration', text: 'Les onglets « Accueil » et « Mon tableau » restent en haut à gauche, et l’Accueil rouvre le dernier des deux choisi.' },
    ],
  },
  {
    version: '2.41.0',
    date: '2026-11-26',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Documentation : les titres se replient comme dans Obsidian, à tous les niveaux (# à ######). La flèche à gauche d’un titre cache sa section jusqu’au titre suivant de même niveau ou plus haut, en Lecture, en Écriture et en Lecture et écriture.',
      },
      { category: 'Amélioration', text: 'Les titres repliés d’une note sont retenus sur l’appareil et communs aux trois modes ; un lien ou le sommaire qui mène dans une section repliée la déplie.' },
    ],
  },
  {
    version: '2.40.0',
    date: '2026-11-26',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Avancement d’un ticket : menu « ⋯ » à droite du « + », avec « Découper en sous-tickets… ». Après confirmation, chaque ligne devient un sous-ticket qui reprend sa personne, son avancement et les champs du ticket, pour le suivre à part.',
      },
    ],
  },
  {
    version: '2.39.0',
    date: '2026-11-26',
    changes: [
      { category: 'Nouveauté', text: 'Description d’un ticket : une image collée ou glissée dans le texte est jointe au ticket et s’affiche à l’endroit du curseur (un autre fichier devient un lien).' },
      { category: 'Nouveauté', text: 'Bouton « Image » dans la barre de la description : choisir une image déjà jointe au ticket, ou en importer une, et la placer n’importe où dans le texte.' },
      { category: 'Amélioration', text: 'Un clic sur une image d’une description ou d’un commentaire l’agrandit.' },
    ],
  },
  {
    version: '2.38.0',
    date: '2026-11-26',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Accueil, premier onglet de la barre latérale et page d’arrivée : vos espaces favoris, ce qui vous est assigné (en retard d’abord), vos notifications importantes, ce que vous avez modifié récemment et vos documents favoris.',
      },
      { category: 'Nouveauté', text: 'Espaces favoris : l’étoile d’une carte (ou son clic droit) met un espace de documentation, un espace de tableaux blancs ou un projet en favori ; les favoris passent en tête des listes et sur l’Accueil.' },
    ],
  },
  {
    version: '2.37.0',
    date: '2026-11-26',
    changes: [
      { category: 'Nouveauté', text: 'Notifications triées par catégorie (mentions, assignations, commentaires, changements), avec le nombre de non lues de chacune.' },
      { category: 'Nouveauté', text: 'Page « Notifications » : toutes les notifications regroupées par jour, ouverte par « Voir toutes les notifications » depuis la cloche.' },
      { category: 'Nouveauté', text: 'Effacer une notification, les notifications lues, ou toutes (dans la catégorie choisie), depuis la cloche ou la page.' },
    ],
  },
  {
    version: '2.36.0',
    date: '2026-11-26',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Étiquettes d’espace : clic droit sur un espace de documentation, un espace de tableaux blancs ou un projet → « Étiquettes… » fige tout son contenu sous un nom (« v1.0 »), fichiers compris. L’espace peut ensuite changer, être vidé ou purgé : l’étiquette, elle, ne change plus.',
      },
      { category: 'Nouveauté', text: 'Une étiquette se consulte en lecture seule (arbre et notes, tableaux, tickets avec commentaires et pièces jointes), se télécharge en ZIP et, pour la documentation et les tableaux blancs, redonne un nouvel espace.' },
    ],
  },
  {
    version: '2.35.0',
    date: '2026-11-26',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Clic droit sur un espace de documentation, un espace de tableaux blancs ou un projet : « Garder hors ligne » en copie tout le contenu sur l’appareil (notes, tableaux, tickets avec commentaires, historique et pièces jointes, images), actualisé toutes les heures, pour le consulter quand le serveur ne répond plus.',
      },
      { category: 'Amélioration', text: 'Une pastille sur la carte d’un espace gardé hors ligne indique l’heure de sa dernière copie, son avancement ou un échec.' },
      { category: 'Sécurité', text: 'Les copies hors ligne s’effacent à la déconnexion et à la connexion d’un autre compte ; une session expirée les garde pour la même personne.' },
    ],
  },
  {
    version: '2.34.0',
    date: '2026-11-26',
    changes: [{ category: 'Nouveauté', text: 'Correcteur orthographique du navigateur dans les zones d’écriture (notes, tickets, commentaires, tableaux blancs), multilingue selon les langues choisies dans le navigateur ; il se coupe dans Mon compte → Préférences.' }],
  },
  {
    version: '2.33.0',
    date: '2026-11-26',
    changes: [
      { category: 'Nouveauté', text: 'Tableau : nouvelle automatisation « Masquer les tickets terminés des livraisons passées » : la colonne « Terminé » ne montre plus les tickets d’une livraison finie, et reste lisible au fil des livraisons.' },
      { category: 'Nouveauté', text: 'Tableau : le menu ⋯ de la colonne « Terminé » choisit d’un clic les tickets terminés affichés (tous, sans ceux des livraisons passées, aucun), pour soi ; une pastille compte les masqués, et la recherche les trouve toujours.' },
    ],
  },
  {
    version: '2.32.0',
    date: '2026-11-26',
    changes: [
      { category: 'Amélioration', text: 'Tableaux blancs : le texte des post-it reste lisible en dézoomant (il grandit pour garder une taille lisible à l’écran, sans couper les mots), et ce qui ne tient plus se termine par « … » ; à 100 %, rien ne change.' },
      { category: 'Amélioration', text: 'Documentation : la note d’un fichier ou d’un dossier s’affiche dans une petite fenêtre au survol de sa ligne dans l’arbre (et des modèles), avec « Modifier la note » pour les éditeurs, au lieu de la bulle du navigateur.' },
      { category: 'Correction', text: 'Tableaux blancs : le cadre de sélection ne prend un lien que s’il l’englobe en entier, comme les autres éléments, au lieu de le prendre dès qu’il en touche un bout.' },
    ],
  },
  {
    version: '2.31.0',
    date: '2026-11-26',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : magnétisme et repères d’alignement, comme dans Whimsical. En déplaçant ou en redimensionnant, les bords et les centres s’alignent sur ceux des éléments voisins, et un élément se cale à égale distance de ses voisins ; des traits de guidage et l’écart le montrent. L’aimant de la barre d’outils l’active ou le coupe (choix retenu), et Alt s’en passe le temps d’un geste.' },
    ],
  },
  {
    version: '2.30.0',
    date: '2026-11-26',
    changes: [
      { category: 'Nouveauté', text: 'Lecture seule hors ligne : si le serveur ne répond plus, l’application continue avec ce qu’elle a gardé sur l’appareil (projets, tickets, notes et tableaux déjà ouverts, leurs images). Un bandeau le signale, toute modification est bloquée, et tout reprend seul dès que le serveur répond.' },
      { category: 'Sécurité', text: 'Les données gardées pour la lecture hors ligne appartiennent au compte connecté et s’effacent à la déconnexion ; l’administration, l’assistant IA et les jetons ne sont jamais gardés.' },
    ],
  },
  {
    version: '2.29.0',
    date: '2026-11-26',
    changes: [
      { category: 'Correction', text: 'Mise à jour de la base : une base passée par la version de développement des pièces jointes figées sautait la création des groupes de personnes (« no such table: doc_access ») ; elle est réparée au démarrage.' },
      { category: 'Amélioration', text: 'Étiquettes de versions : les pièces jointes sont figées avec la version. Une note étiquetée garde ses images telles qu’elles étaient (même remplacées ou supprimées depuis, et pour une ancienne version, celles d’alors) ; un tableau étiqueté garde ses images et ses icônes ajoutées. Copier ou restaurer la version les remet dans l’espace, et les liens suivent.' },
    ],
  },
  {
    version: '2.28.0',
    date: '2026-11-25',
    changes: [
      { category: 'Nouveauté', text: 'Documentation et tableaux blancs : clic droit sur un ou plusieurs éléments, « Déplacer vers… » les envoie dans un autre espace, à sa racine ou dans un de ses dossiers ; ils gardent leur historique, leurs commentaires et leur partage.' },
      { category: 'Sécurité', text: 'Un élément déplacé quitte aussitôt l’ancien espace pour qui n’a pas accès au nouveau, y compris pour l’assistant IA et la recherche sémantique ; les images d’un tableau déplacé sont copiées dans son nouvel espace.' },
      { category: 'Amélioration', text: 'Tableaux blancs : Ctrl + clic et Maj + clic sélectionnent plusieurs éléments dans l’arbre.' },
      { category: 'Nouveauté', text: 'Mentions « @ » : des pastilles filtrent par type (personnes, tickets, documents, tableaux blancs, versions), chacun avec son icône et sa couleur ; « Voir tout… » ouvre une fenêtre pour trouver vite l’élément quand la liste ne suffit pas.' },
      { category: 'Amélioration', text: 'Recherche Ctrl + K : les mêmes pastilles par catégorie (Tab pour passer de l’une à l’autre), et les tableaux blancs y sont trouvés.' },
      { category: 'Nouveauté', text: 'Documentation : « Image » propose de réutiliser une image déjà rangée dans l’espace (recherche, vignettes) ou d’en importer une depuis l’ordinateur ; l’image s’insère sur sa propre ligne.' },
      { category: 'Nouveauté', text: 'Blocs de code : une pastille en haut à droite affiche leur langage ; un clic permet d’en choisir un autre.' },
      { category: 'Nouveauté', text: 'Documentation : l’adresse suit l’endroit lu (`#etape-2+12` : le titre au-dessus et le décalage) ; en changeant de note ou d’onglet puis en revenant, avec Précédent ou en ouvrant un lien partagé, la note s’ouvre au même endroit.' },
    ],
  },
  {
    version: '2.27.0',
    date: '2026-11-25',
    changes: [
      { category: 'Nouveauté', text: 'Groupes : un nouvel onglet « Groupes » rassemble des personnes pour les ajouter ou les retirer d’un coup des projets, des espaces de documentation et des tableaux blancs.' },
      { category: 'Nouveauté', text: 'Un groupe reçoit un rôle (par exemple Lecteur) et une personne du groupe peut recevoir en plus son propre rôle (par exemple Éditeur), comme sur Google Drive : le rôle le plus large l’emporte.' },
      { category: 'Sécurité', text: 'Ajouter ou retirer une personne d’un groupe, changer le rôle d’un groupe ou le supprimer met à jour ses accès aussitôt, y compris dans un document ou un tableau déjà ouvert.' },
      { category: 'Sécurité', text: 'L’assistant IA et la recherche sémantique suivent les groupes : une personne retirée d’un groupe ne retrouve plus rien de ce qu’elle voyait seulement par lui.' },
    ],
  },
  {
    version: '2.26.1',
    date: '2026-11-25',
    changes: [{ category: 'Correction', text: 'Documentation : après une sélection (Ctrl A, ou un passage choisi à la souris), un clic dans le texte la défait de nouveau entièrement.' }],
  },
  {
    version: '2.26.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : un dossier peut changer d’icône et de couleur (clic droit, « Icône et couleur… ») pour se repérer d’un coup d’œil dans l’arbre ; le site web de l’espace les reprend.' },
      { category: 'Correction', text: 'Les interrupteurs ne sont plus écrasés ni coupés à côté d’un long texte (recherche sémantique d’un projet ou d’un espace, réglages, HTTPS…), et l’administration ne déborde plus de l’écran sur téléphone.' },
    ],
  },
  {
    version: '2.25.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Étiquettes de versions : donnez un nom (« v1.0 », « Validé client »…) à une version d’une note ou d’un tableau blanc. Une version étiquetée n’est jamais supprimée de l’historique, et se cite avec @ : le lien ouvre cette version précise, et l’aperçu d’un tableau cité la dessine.' },
      { category: 'Nouveauté', text: 'Documentation : un sélecteur de version dans la barre de la note passe rapidement à une version étiquetée ou récente. Une ancienne version s’affiche en lecture seule : copiez-la dans une nouvelle note pour l’écrire, ou repartez de la dernière version.' },
      { category: 'Amélioration', text: 'Tableaux blancs : le mode Historique montre les étiquettes, permet d’étiqueter, de renommer ou de retirer une étiquette, de sauter à une version étiquetée et de revenir à la dernière version.' },
    ],
  },
  {
    version: '2.24.3',
    date: '2026-11-24',
    changes: [{ category: 'Amélioration', text: 'Projets, documentations et tableaux blancs se distinguent d’un coup d’œil : chaque carte porte à gauche une barre à la couleur de son module (bleu, vert, ambre), reprise par l’icône du module dans la barre latérale. Le rôle (propriétaire, éditeur, lecteur…) et l’accès avec droit admin ne s’affichent plus qu’en icône, avec leur texte au survol : le nom de l’espace garde toute la place, et s’affiche en entier au survol.' }],
  },
  {
    version: '2.24.2',
    date: '2026-11-24',
    changes: [{ category: 'Amélioration', text: 'Tableaux blancs : la fenêtre « Données du graphique » montre l’aperçu du graphique pendant l’édition (titre, type et valeurs, à chaque saisie), avant d’enregistrer.' }],
  },
  {
    version: '2.24.1',
    date: '2026-11-24',
    changes: [
      { category: 'Amélioration', text: 'Ctrl Alt I (Ctrl Option I sur Mac) ouvre l’assistant IA sur une nouvelle conversation.' },
      { category: 'Amélioration', text: 'Administration → Performance prend en compte la documentation, les tableaux blancs et l’assistant : notes, images, versions, commentaires, tableaux et leurs éléments, images des tableaux, corbeille, index de la recherche sémantique, conversations, et l’édition collaborative en cours (notes et tableaux ouverts, personnes connectées, visiteurs par un lien de partage), aussi dans le graphique temps réel.' },
    ],
  },
  {
    version: '2.24.0',
    date: '2026-11-24',
    changes: [{ category: 'Nouveauté', text: 'Documentation : un bouton à côté du sommaire affiche les numéros de ligne, dans tous les modes. En lecture, ils sont en marge de chaque bloc, élément de liste, rangée de tableau et ligne de code ; en « Lecture et écriture », la marge se colle au texte. Le choix est retenu.' }],
  },
  {
    version: '2.23.1',
    date: '2026-11-24',
    changes: [{ category: 'Amélioration', text: 'Ctrl I (Cmd I sur Mac) ouvre l’assistant IA de n’importe où, ramène au champ de saisie s’il est déjà ouvert, et le referme depuis le panneau. Dans l’éditeur d’une note ou d’une description, Ctrl I reste l’italique.' }],
  },
  {
    version: '2.23.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Recherche sémantique (RAG) pour l’assistant IA : dans Administration → IA, on branche un modèle d’embeddings compatible OpenAI (Ollama, LM Studio…) avec le bon format pour EmbeddingGemma, Nomic Embed ou Qwen3 Embedding, un bouton « Tester » et une réindexation automatique toutes les X heures ou jours. Chaque projet, espace de documentation et espace de tableaux l’active dans ses réglages (désactivé par défaut) ; l’assistant y cherche alors par le sens, dans les seuls projets et espaces de la personne qui pose la question, et cite les passages trouvés.' },
    ],
  },
  {
    version: '2.22.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Assistant IA : il cite ce dont il parle par des liens qui ouvrent l’élément (ticket, projet, note, tableau blanc), et liste sous sa réponse les sources qu’il a lues. Il cite au besoin des lignes précises d’une note, qui s’ouvre sur ces lignes surlignées (en lecture comme en écriture), ou des éléments d’un tableau, qui s’ouvre sur eux. Ces liens s’écrivent aussi à la main : `@[Guide](doc:12#L4-9)`, `@[Schéma](board:7#el:…)`.' },
    ],
  },
  {
    version: '2.21.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Application installable (PWA) : « Installer l’application » dans le menu du compte (ou les consignes pour Safari sur iPhone, iPad et Mac). Elle s’ouvre dans sa propre fenêtre, aux couleurs du thème, avec le nom et le logo choisis dans la personnalisation, des raccourcis vers les modules, le nombre de notifications non lues sur son icône, et s’ouvre même sans réseau (en le signalant, plutôt que de demander de se reconnecter).' },
    ],
  },
  {
    version: '2.20.0',
    date: '2026-11-24',
    changes: [
      { category: 'Nouveauté', text: 'Assistant IA et images : il liste les images d’une note, d’un espace, d’un tableau blanc ou d’un ticket, et, avec un modèle qui a la vision, les regarde. Sur un tableau blanc ouvert, il le voit d’emblée dessiné, et peut regarder de près une zone ou des éléments pour lire un détail ; les images regardées s’affichent dans ses étapes.' },
    ],
  },
  {
    version: '2.19.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: '« Remplacer l’image… » au clic droit sur les images : dans la documentation (arbre, image ouverte, note en lecture ou en écriture), sur les tableaux blancs et dans les pièces jointes des tickets. L’image change sur place et garde son nom : les notes qui la montrent affichent la nouvelle, et l’ancienne reste 15 jours dans la corbeille.' },
    ],
  },
  {
    version: '2.18.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Tableau blanc cité dans une note : après un @, une petite barre propose son affichage, comme dans Whimsical : simple lien, carte, image seule, ou vue intégrée où l’on se déplace et où l’on zoome. Le choix se change ensuite au survol du tableau affiché, ou par un clic droit.' },
      { category: 'Amélioration', text: 'Export des tableaux blancs : l’image est dessinée dans le thème par défaut, quel que soit celui de votre écran, et le réglage « Thème » permet d’en choisir un autre (prédéfini, à vous, ou celui affiché à l’écran).' },
      { category: 'Amélioration', text: 'Documentation : les adresses web (http, https) d’une note s’ouvrent dans un autre onglet du navigateur, et plus dans un onglet de la documentation.' },
    ],
  },
  {
    version: '2.17.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Suivre une personne, comme dans Figma : sur une note ou un tableau blanc, cliquez sur l’avatar de quelqu’un pour voir ce qu’il regarde. Votre vue le suit (défilement, zoom, et même quand il ouvre une autre note ou un autre tableau de l’espace) jusqu’à votre première action ; un œil sur votre avatar lui indique que vous le suivez.' },
      { category: 'Amélioration', text: 'Tableaux blancs : les points de liaison de l’élément sélectionné restent affichés, et ceux du survol attendent un instant avant de changer ou de disparaître : entre deux formes qui se chevauchent, on a le temps d’aller dessus.' },
    ],
  },
  {
    version: '2.16.1',
    date: '2026-11-23',
    changes: [
      { category: 'Correction', text: 'Le message « Mise à jour disponible » ne revient plus en boucle : quand recharger la page ne peut rien changer, il explique quoi faire (reconstruire l’interface sur le serveur, redémarrer le serveur ou vider le cache) au lieu de reproposer la mise à jour. L’exécutable refuse aussi d’embarquer une interface d’une autre version.' },
    ],
  },
  {
    version: '2.16.0',
    date: '2026-11-23',
    changes: [
      { category: 'Amélioration', text: 'Les images envoyées (pièces jointes des tickets, images des notes et des tableaux blancs) sont converties automatiquement en WebP, qualité 80 %, pour prendre moins de place. Les GIF, les SVG et les autres fichiers partent tels quels.' },
      { category: 'Amélioration', text: 'Tableaux blancs : l’import draw.io reprend aussi les images intégrées au diagramme, envoyées dans l’espace et posées à leur place ; une image hébergée sur un autre site garde un cadre à son nom.' },
    ],
  },
  {
    version: '2.15.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Assistant IA : dans Administration → IA, chaque modèle a ses réglages de réflexion, ceux que le panneau propose. Des préréglages sont fournis pour OpenAI, Qwen et DeepSeek V4.1 Flash, et « Personnalisé » permet d’écrire les siens (nom et paramètres envoyés au fournisseur).' },
      { category: 'Amélioration', text: 'Assistant IA : un préréglage de fournisseur « Qwen » (Alibaba Cloud Model Studio), et les réglages de réflexion de Qwen et de DeepSeek V4 sont reconnus d’après le nom du modèle.' },
    ],
  },
  {
    version: '2.14.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : les outils Forme et Composant de maquette ouvrent une palette en colonne où chaque élément se voit tel qu’il sera posé. Une recherche en tête filtre le bloc ouvert et propose, en petit, ce qui correspond ailleurs (autres éléments, icônes).' },
      { category: 'Nouveauté', text: 'Tableaux blancs : dans le choix d’une icône, on règle son style (contour, teinté ou plein) et sa couleur avant de la poser ; le style se change aussi dans la barre de mise en forme.' },
      { category: 'Correction', text: 'Documentation : un tableau blanc cité dans une note montre ses images et ses icônes ajoutées, au lieu d’un cadre avec leur nom.' },
      { category: 'Correction', text: 'Tableaux blancs : les onglets de l’ajout rapide et du menu des icônes ne sont plus écrasés.' },
    ],
  },
  {
    version: '2.13.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : mode « Historique », à côté d’Annuler, comme la frise de Whimsical. On parcourt les versions du tableau (curseur, flèches ou lecture automatique), il s’affiche tel qu’il était et ce que chaque version ajoute ou modifie est entouré.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : depuis l’historique, une version se restaure ou se copie dans un nouveau tableau, après confirmation. L’état d’avant une restauration reste dans l’historique.' },
      { category: 'Amélioration', text: 'Les fenêtres de confirmation gardent une largeur lisible, même avec un long message.' },
    ],
  },
  {
    version: '2.12.1',
    date: '2026-11-23',
    changes: [
      { category: 'Amélioration', text: 'Tableaux blancs : la fenêtre d’export montre à droite l’aperçu de ce qui sera enregistré (tout le tableau ou la sélection, avec ou sans fond) et la taille du fichier.' },
      { category: 'Amélioration', text: 'Tableaux blancs : le titre d’une section garde une taille lisible quel que soit le zoom.' },
      { category: 'Correction', text: 'Tableaux blancs : le point bleu d’un côté d’où part déjà un lien ne disparaît plus quand on s’en approche, on peut en tirer un autre lien.' },
      { category: 'Correction', text: 'Tableaux blancs : la barre de mise en forme se place plus haut et ne recouvre plus le point bleu du haut de l’élément choisi.' },
    ],
  },
  {
    version: '2.12.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : « Exporter… » (menu ⋯ et clic droit) enregistre tout le tableau ou la sélection en PNG, WebP, SVG ou PDF, à l’échelle choisie et avec ou sans fond, ou copie l’image, comme dans Whimsical.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : import de diagrammes draw.io (fichier .drawio ou XML, compressé ou non, ou XML collé), depuis le clic droit « Importer » ou le bouton d’import : formes, textes, conteneurs, couleurs et liens sont repris.' },
      { category: 'Nouveauté', text: 'Liens : accroche précise n’importe où le long d’un côté, points de passage à ajouter, déplacer ou retirer (double-clic), segments d’un lien coudé à décaler pour qu’il passe ailleurs, et sauts aux croisements (arc, coupure ou pointe).' },
      { category: 'Nouveauté', text: 'Liens animés : tirets qui défilent, points qui circulent, pulsation ou comète, vers l’arrivée ou vers le départ, avec la vitesse et la couleur de son choix.' },
      { category: 'Amélioration', text: 'Espaces de documentation et de tableaux blancs : une pastille « Accès avec droit admin » signale un espace où l’on n’entre que par ses droits d’administration.' },
    ],
  },
  {
    version: '2.11.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Tableaux blancs : nouveau mode « Maquette » pour prototyper des écrans comme dans Whimsical : fenêtre de navigateur, téléphone, barre de navigation, onglets, boutons, champs, cases à cocher, interrupteurs, curseurs, cartes, fenêtres de dialogue… Chaque composant a ses réglages : style, état coché, valeur, taille du texte et couleur.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : l’épaisseur d’un lien se choisit, du trait fin à la grosse flèche pleine et cerclée (simple ou double), comme dans Google Drawings.' },
      { category: 'Correction', text: 'Tableaux blancs : les points bleus de liaison réapparaissent après un déplacement ou un zoom à la molette, sans devoir rappuyer sur C.' },
      { category: 'Correction', text: 'Tableaux blancs : la barre de mise en forme ne passe plus sur deux lignes par-dessus l’élément choisi.' },
      { category: 'Correction', text: 'Tableaux blancs : la touche / ouvre l’ajout rapide sans ouvrir aussi la recherche générale.' },
    ],
  },
  {
    version: '2.10.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : « Actualiser depuis le disque » (réglages de l’espace) relit le dossier de l’espace sur le serveur : les notes, images et dossiers ajoutés à la main entrent dans l’espace, les fichiers modifiés à côté sont relus, et ceux qui ont disparu passent à la corbeille.' },
      { category: 'Nouveauté', text: 'Documentation : sélection multiple dans l’arbre des fichiers, comme dans un explorateur : Ctrl (Cmd) + clic, Maj + clic, Maj + flèches et Ctrl A ; la sélection se supprime (Suppr), se glisse vers un dossier ou s’ouvre dans des onglets.' },
      { category: 'Correction', text: 'Documentation : on ne peut plus avoir un fichier et un dossier choisis en même temps dans l’arbre.' },
    ],
  },
  {
    version: '2.9.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : la recherche dans la note comprend la syntaxe de recherche d’Obsidian : "phrase exacte", OR, -mot, /expression/, match-case:, ignore-case:, tag:, task:, task-todo:, task-done:, line:( ) et section:( ), avec une aide (?) et « Expliquer la recherche ».' },
      { category: 'Amélioration', text: 'Documentation : en « Lecture et écriture », la recherche montre la syntaxe Markdown qu’elle trouve (chercher **s surligne **s, astérisques comprises), et un résultat dans un tableau ou un bloc s’affiche en Markdown ; en lecture, un lien propose de chercher dans le Markdown.' },
      { category: 'Amélioration', text: 'Documentation : dans un tableau, Maj Entrée fait un vrai retour à la ligne dans la cellule, sans afficher <br> (toujours visible avec « Modifier le Markdown »), et Haut et Bas parcourent les lignes de la cellule.' },
    ],
  },
  {
    version: '2.8.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : les tableaux s’éditent comme dans Obsidian : poignées de ligne et de colonne (clic pour le menu, glisser pour déplacer), sélection de cellules à la souris, avec Maj ou Ctrl A, et copier, couper, coller ou vider (Suppr) une sélection, une ligne ou une colonne.' },
      { category: 'Nouveauté', text: 'Documentation : copier-coller de tableaux avec Excel, Google Sheets, Word ou Slides, dans les deux sens ; coller un tableau dans une note le transforme en tableau Markdown, et coller dans un tableau l’agrandit au besoin.' },
      { category: 'Amélioration', text: 'Documentation : dupliquer une ligne ou une colonne, et trier un tableau de A à Z ou de Z à A d’après une colonne.' },
      { category: 'Correction', text: 'Documentation : en « Lecture et écriture », la sélection de texte est bien visible dans une citation, un code ou un surlignage, sans déborder à côté du texte.' },
      { category: 'Correction', text: 'Documentation : le texte entre crochets ([REQ-012]), les mentions et les appels de notes de bas de page prennent la couleur des liens du thème, et les cases à cocher celle des puces.' },
    ],
  },
  {
    version: '2.7.0',
    date: '2026-11-23',
    changes: [
      { category: 'Nouveauté', text: 'Projets : rappel d’avancement (Réglages → Automatisation) : pendant une livraison en cours, chaque personne qui a des tickets « En cours » est invitée à mettre à jour son avancement, en pourcentage ou par un commentaire ; une balise dans l’en-tête du projet liste ses tickets, et les cartes indiquent qui ne l’a pas fait.' },
      { category: 'Nouveauté', text: 'Documentation : nouvelle recherche dans la note (Ctrl F), à la manière de VS Code : compteur de résultats, casse, mot entier, expressions régulières, et remplacement en écriture (Ctrl H).' },
      { category: 'Nouveauté', text: 'Documentation : un lien web s’ouvre dans un onglet de la documentation ; Ctrl clic l’ouvre dans une nouvelle page du navigateur, et Ctrl clic sur une note l’ouvre dans un nouvel onglet.' },
      { category: 'Nouveauté', text: 'Documentation : coloration syntaxique des blocs de code selon leur langage (```python, ```sql…), en lecture comme en écriture.' },
      { category: 'Nouveauté', text: 'Documentation : après « == », l’autocomplétion propose les billes de couleur des surlignages (==🟢 Validé==).' },
      { category: 'Amélioration', text: 'Documentation : l’arbre des fichiers garde en haut les dossiers ouverts pendant le défilement, comme dans VS Code, et les fichiers s’alignent à gauche, sous l’icône de leur dossier.' },
      { category: 'Amélioration', text: 'Documentation : passer de Lecture à Lecture et écriture ou à Écriture garde la même position dans la note.' },
      { category: 'Amélioration', text: 'Thèmes : avec les thèmes du site, le code en ligne, les citations, les puces et les en-têtes de tableau prennent la couleur du thème.' },
      { category: 'Correction', text: 'Documentation : les formules $…$ et les balises HTML en ligne (<sup>, <sub>, <kbd>, <mark>…) s’affichent aussi en « Lecture et écriture », même avec des _ ou des * dans la formule.' },
      { category: 'Correction', text: 'Documentation : les titres numérotés (« 1. Disponibilité ») gardent leur numéro dans le Sommaire, et les liens d’une table des matières (#1-disponibilite, {#id}, <a id>) mènent au bon titre.' },
    ],
  },
  {
    version: '2.6.4',
    date: '2026-11-20',
    changes: [
      { category: 'Correction', text: 'Documentation : en « Lecture et écriture », le gras, les citations et le code en ligne suivent le thème courant comme en lecture : couleur du gras dans une citation, barre et fond des citations sans italique, fond et police du code.' },
    ],
  },
  {
    version: '2.6.3',
    date: '2026-11-20',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : chaque espace peut choisir, dans ses réglages, le dossier où vont les images collées ou glissées dans une note.' },
      { category: 'Amélioration', text: 'Administration : le dossier par défaut des images collées se règle dans Documentation, et s’appelle désormais « Pictures » au lieu de « images » ; les images déjà rangées ne bougent pas.' },
    ],
  },
  {
    version: '2.6.2',
    date: '2026-11-19',
    changes: [
      { category: 'Amélioration', text: 'Documentation : en écriture avec l’aperçu à côté, l’aperçu suit le curseur et le défilement de l’éditeur.' },
      { category: 'Correction', text: 'Documentation : les couleurs d’un thème personnalisé (titres, liens, code, citations…) s’appliquent aussi en « Lecture et écriture » et dans le source.' },
      { category: 'Correction', text: 'Documentation : sélectionner du texte ne surligne plus des bouts de mots partout dans la note ; seules les autres occurrences d’un mot entier sont marquées, discrètement, en « Écriture ».' },
    ],
  },
  {
    version: '2.6.1',
    date: '2026-11-18',
    changes: [
      { category: 'Amélioration', text: 'Notifications : un agent qui crée ou commente des tickets avec votre jeton d’API ne vous y abonne plus ; les personnes assignées ou mentionnées les suivent toujours.' },
      { category: 'Amélioration', text: 'Notifications : le niveau « Mentions seulement » devient « Mentions et assignations » et prévient aussi quand on vous assigne un ticket.' },
    ],
  },
  {
    version: '2.6.0',
    date: '2026-11-18',
    changes: [
      { category: 'Nouveauté', text: 'Thèmes personnalisés : chaque couleur se règle une à une, celles de l’interface comme celles du rendu des notes (titres, liens, code, citations, tableaux…), avec un aperçu en direct, et un thème peut avoir ses propres polices.' },
      { category: 'Nouveauté', text: 'Thèmes partagés : un thème s’exporte en fichier et s’importe, ou se publie dans la bibliothèque du site, où chacun l’ajoute à ses thèmes d’un clic.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : grouper et dégrouper des éléments (Ctrl G, Ctrl Maj G ou clic droit) ; un clic prend tout le groupe, un double-clic y entre pour choisir un seul élément.' },
      { category: 'Nouveauté', text: 'Notifications : chacun choisit, projet par projet, ce qui le notifie (tout, sa participation par défaut, ses mentions seulement, ou rien), depuis la cloche de l’en-tête du projet ou Mon compte → Notifications.' },
      { category: 'Nouveauté', text: 'Notifications du navigateur : une notification système prévient quand FastBoard n’est pas au premier plan, et un clic ouvre le ticket ou la note.' },
      { category: 'Amélioration', text: 'Documentation : le texte des notes se centre sur l’écran pour lire sans tourner la tête ; dans Apparence, on peut aussi le centrer dans sa colonne ou lui laisser toute la largeur, et choisir sa police et sa taille.' },
      { category: 'Amélioration', text: 'Connexion : la session ne s’arrête plus 14 jours après la connexion mais après 30 jours sans utilisation, et la page de connexion mémorise l’adresse e-mail.' },
      { category: 'Amélioration', text: 'Tableaux blancs : clic droit (ou « ⋯ ») sur les tableaux de la vue d’ensemble d’un espace pour les ouvrir, renommer, dupliquer, partager ou supprimer.' },
      { category: 'Amélioration', text: 'Notifications : une personne mentionnée dans un ticket le suit, et le bouton « Suivre » se met à jour en direct.' },
      { category: 'Correction', text: 'Commentaires : l’avatar d’une personne mentionnée avec @ n’est plus écrasé.' },
    ],
  },
  {
    version: '2.5.0',
    date: '2026-11-17',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : chaque espace a ses modèles de notes, en bas de l’arbre. Une nouvelle note peut partir d’un modèle : son titre, la date, l’heure et son auteur remplacent les variables.' },
      { category: 'Nouveauté', text: 'Documentation : « Enregistrer comme modèle » sur une note, et « Insérer un modèle » au curseur pendant l’écriture.' },
      { category: 'Amélioration', text: 'Assistant IA : il voit les modèles d’un espace de documentation et peut créer une note d’après l’un d’eux.' },
    ],
  },
  {
    version: '2.4.2',
    date: '2026-11-17',
    changes: [
      { category: 'Correction', text: 'Documentation : la bille de couleur d’un surlignage (==🟢 Titre==) ne s’affiche plus, elle donne seulement sa couleur, en lecture comme en « Lecture et écriture ».' },
      { category: 'Amélioration', text: 'Avancement : une personne dont la ligne n’est plus à 0 % est entourée de bleu (de vert une fois terminée), dans le ticket, les cartes, la liste et le Gantt.' },
    ],
  },
  {
    version: '2.4.1',
    date: '2026-11-17',
    changes: [{ category: 'Amélioration', text: 'Tableaux blancs : des nœuds de carte mentale glissés près d’un autre nœud s’y rattachent, comme dans Whimsical ; le nœud qui les recevra s’éclaire et un lien en pointillés montre le rattachement.' }],
  },
  {
    version: '2.4.0',
    date: '2026-11-17',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Tableaux blancs : un nouvel espace de travail à la manière de Whimsical, rangé en espaces et en dossiers comme la documentation, et dessiné à plusieurs en temps réel.',
      },
      {
        category: 'Nouveauté',
        text: 'Tableaux blancs : quatre modes dans la barre latérale (diagramme, post-it avec votes, carte mentale, dessin libre), formes, liens, sections, sélection, zoom et annulation.',
      },
      { category: 'Nouveauté', text: 'Tableaux blancs : présence en direct, avec le curseur et le nom de chacun, ce que les autres ont sélectionné, et les éléments qui bougent pendant qu’on les déplace.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : partage par adresse en plus des membres de l’espace, à toutes les personnes connectées, à une liste de personnes ou à tout le monde sans compte, en lecture ou en modification, avec un mot de passe au choix.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : rétroliens, comme pour les notes : les notes et tickets qui mentionnent un tableau, les tableaux qui le montrent, et ce que montrent ses Fast Elements ; une note liste aussi les tableaux qui la citent.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : clic droit « Ajouter un élément… » ou touche / : un ajout rapide avec recherche pose une forme, un texte, une icône, une image ou un modèle.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : bibliothèque de plus de 2 000 icônes, couleur et épaisseur réglables, complétée par les icônes SVG ajoutées par les administrateurs.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : images et SVG envoyés dans un espace (bouton, glisser-déposer ou coller), réutilisables par tous ses membres.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : modèles façon « prefab » : une sélection devient un modèle, ses copies se posent en un clic, signalent quand le modèle change et se remettent à jour ; un modèle se modifie dans sa propre vue.' },
      { category: 'Nouveauté', text: 'Assistant IA : il lit les tableaux blancs et, si on l’autorise, y dessine (Mermaid), pose des post-it, modifie ou retire des éléments et crée des tableaux.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : cartes mentales à la manière de Whimsical : un « + » sur le nœud choisi ajoute un enfant (ou un frère), plusieurs nœuds se déplacent d’un glisser avec leurs branches, et Alt + flèches les monte, les descend ou change leur niveau.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : un Fast Element affiche un ticket, une note, un dossier, un espace de documentation ou un autre tableau, tenu à jour.' },
      { category: 'Nouveauté', text: 'Tableaux blancs : tableaux de données et graphiques Chart.js (barres, courbes, camembert, anneau, radar).' },
      {
        category: 'Nouveauté',
        text: 'Tableaux blancs : export d’une sélection en Markdown Mermaid, et import d’un organigramme ou d’une carte mentale Mermaid, mis en page automatiquement.',
      },
      { category: 'Nouveauté', text: 'Documentation et tickets : @ mentionne un tableau blanc, avec son aperçu au survol ; seul sur sa ligne, il s’affiche en grand aperçu, en thème clair ou sombre.' },
      { category: 'Correction', text: 'Assistant IA : un fournisseur en HTTPS signé par l’autorité de votre entreprise (ou derrière un proxy qui inspecte le HTTPS) est reconnu, et une connexion qui échoue en donne la cause au lieu de « fetch failed ».' },
      { category: 'Amélioration', text: 'Assistant IA : option « Vérifier le certificat HTTPS » par fournisseur, pour un serveur au certificat auto-signé.' },
    ],
  },
  {
    version: '2.3.0',
    date: '2026-11-17',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Documentation : [[ propose les notes et les images de l’espace, cherchées par leur nom ou leur chemin, avec une miniature des images ; [[# propose les titres de la note.',
      },
      { category: 'Nouveauté', text: 'Documentation : un surlignage qui commence par une bille de couleur (==🟢 Validé==) prend sa couleur, comme dans Obsidian.' },
      { category: 'Amélioration', text: 'Documentation : la taille d’une image notée à la manière d’Obsidian (![[image.png|300]]) est respectée.' },
      { category: 'Correction', text: 'Documentation : les images ![[Dossier/image.png]] s’affichent en « Lecture et écriture », et un chemin partiel retrouve l’image où qu’elle soit dans l’espace.' },
      {
        category: 'Correction',
        text: 'Documentation : un lien vers un titre de la note ([Texte](#Titre), [[#Titre]]) y amène au lieu de passer en écriture, même quand l’ancre est écrite autrement (tirets, ^).',
      },
    ],
  },
  {
    version: '2.2.0',
    date: '2026-11-16',
    changes: [
      { category: 'Nouveauté', text: 'Navigation : une barre latérale remplace la barre du haut, pour laisser toute la hauteur au contenu. Le compte est en bas, l’assistant et les notifications aussi.' },
      { category: 'Nouveauté', text: 'Recherche : une palette au centre de l’écran (Ctrl K), qui propose vos favoris avant même de taper.' },
      { category: 'Nouveauté', text: 'Documentation : des onglets comme dans Obsidian, chacun avec ses flèches précédent et suivant, et une page d’accueil avec vos favoris et les notes récentes.' },
      { category: 'Nouveauté', text: 'Documentation : les favoris, sur une note ou d’un clic droit, se retrouvent en tête de la page Documentations et dans la recherche.' },
      { category: 'Nouveauté', text: 'Documentation : « Lecture et écriture » fonctionne comme Obsidian : le texte reste rendu, et seule la syntaxe sous le curseur réapparaît.' },
      {
        category: 'Nouveauté',
        text: 'Documentation : support du Markdown Obsidian, réglable par espace et activé d’office : callouts, ==surlignage==, %%commentaires%%, #étiquettes, notes de bas de page, propriétés et notes intégrées.',
      },
      { category: 'Nouveauté', text: 'Documentation : un espace peut devenir un site web en lecture seule, ouvert à ses membres, à des personnes choisies ou à tout le monde, avec sa page d’accueil, sa recherche (Ctrl K), son sommaire et un thème sombre.' },
      { category: 'Nouveauté', text: 'Documentation : les tableaux s’écrivent directement dans leurs cellules en « Lecture et écriture », comme dans Obsidian ; Tab et Entrée passent d’une cellule à l’autre, le clic droit ajoute, déplace ou aligne lignes et colonnes.' },
      { category: 'Nouveauté', text: 'Assistant IA : « Éditer », à côté du contexte, choisit à la main les projets, tickets, espaces et notes à lui donner, avec des suggestions (éléments parents et en lien) et une recherche.' },
      { category: 'Amélioration', text: 'Documentation : rétroliens, liens, commentaires et compte des mots sont réunis en bas à droite, et s’ouvrent dans un panneau flottant.' },
      { category: 'Amélioration', text: 'Documentation : un clic sur un dossier le sélectionne, la flèche le déplie ; le clic droit donne ses infos (taille totale comprise) et une note sur son rôle.' },
      { category: 'Amélioration', text: 'Documentation : le clic droit sur un bloc rendu (tableau, code, callout…) propose « Modifier le Markdown ».' },
      { category: 'Amélioration', text: 'Documentation : les images s’ouvrent en plein écran ; au survol ou au clic droit, deux boutons pour les agrandir ou modifier leur Markdown.' },
      { category: 'Amélioration', text: 'Documentation : un ticket mentionné montre son aperçu au survol, aussi en « Lecture et écriture ».' },
      { category: 'Amélioration', text: 'Documentation : la colonne des fichiers se replie pour laisser toute la largeur à la note.' },
      { category: 'Correction', text: 'Documentation : précédent et suivant du navigateur passent d’une note à l’autre au lieu de quitter la page.' },
      { category: 'Correction', text: 'Projets : les liens vers l’API restent en bas de la page.' },
      { category: 'Correction', text: 'Documentation : la coloration du source reste lisible sur fond sombre.' },
    ],
  },
  {
    version: '2.1.0',
    date: '2026-11-05',
    changes: [
      { category: 'Nouveauté', text: 'Documentation : un sommaire à gauche de la note, en lecture et en lecture et écriture, reprend ses titres et sous-titres et y amène d’un clic.' },
      {
        category: 'Nouveauté',
        text: 'Documentation : à l’import d’un fichier ou d’un ZIP, un comparateur montre les deux versions côte à côte, avec ce qui est ajouté, retiré ou changé. Vous choisissez bloc par bloc, et le résultat reste modifiable avant d’importer.',
      },
      { category: 'Nouveauté', text: 'Documentation : le même comparateur dans l’historique d’une note, pour ne reprendre que certains blocs d’une ancienne version.' },
      { category: 'Nouveauté', text: 'Assistant IA : il connaît la note ouverte, cherche et lit dans la documentation, et peut créer ou modifier des notes avec vos droits, en vous montrant chaque changement.' },
      { category: 'Amélioration', text: 'Documentation : importer ou exporter un .md se fait au clic droit dans l’arbre, y compris pour déposer un nouveau fichier dans un dossier.' },
      { category: 'Amélioration', text: 'Avancement : des lignes bien plus compactes, sur une seule ligne quand le texte le permet. Le crayon, la poignée et la suppression apparaissent au survol.' },
      { category: 'Amélioration', text: 'Avancement : une ligne est terminée quand sa barre atteint 100 %, sans case à cocher. La supprimer demande une confirmation.' },
      { category: 'Correction', text: 'Documentation : un fichier enregistré sous Windows n’apparaît plus comme entièrement modifié à l’import.' },
      { category: 'Correction', text: 'Documentation : ce qui venait d’être tapé reste dans l’historique quand la note est remplacée par un import ou une restauration.' },
    ],
  },
  {
    version: '2.0.0',
    date: '2026-11-04',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Documentation : nouvel onglet « Documentations », activable dans l’administration. Des espaces de fichiers Markdown en dossiers, écrits à plusieurs en temps réel, avec lecture et écriture, Mermaid, images, membres et rôles, et 15 jours d’historique et de corbeille.',
      },
      {
        category: 'Nouveauté',
        text: 'Documentation : nouveau mode « Lecture et écriture ». La note s’affiche rendue, et un clic sur un texte ou un bloc le modifie directement.',
      },
      {
        category: 'Nouveauté',
        text: 'Documentation : barre d’outils, commandes / et menu du clic droit pour écrire plus vite : titres, listes, tableaux, code, Mermaid, images, blocs à dupliquer ou déplacer.',
      },
      {
        category: 'Nouveauté',
        text: 'Documentation : un clic droit sur un passage sélectionné permet de le commenter, de mentionner des personnes, de répondre et de résoudre le fil.',
      },
      {
        category: 'Nouveauté',
        text: 'Documentation : les liens et rétroliens d’une note, notes et tickets, sont visibles d’un coup d’œil.',
      },
      {
        category: 'Nouveauté',
        text: 'Documentation : export et réimport avec fusion ligne à ligne, d’un clic droit sur un espace, un dossier ou un fichier. Le ZIP reproduit exactement l’arborescence et s’ouvre comme un coffre Obsidian.',
      },
      {
        category: 'Nouveauté',
        text: 'La recherche générale trouve aussi les documents, par leur titre ou leur contenu.',
      },
      {
        category: 'Nouveauté',
        text: 'Le survol d’une mention de ticket affiche un aperçu du ticket, et celui du nombre de commentaires affiche les derniers commentaires.',
      },
      {
        category: 'Nouveauté',
        text: 'Mentions : @ propose aussi les fichiers de documentation dans les tickets, et les personnes, tickets et fichiers dans les documents.',
      },
      {
        category: 'Nouveauté',
        text: 'Administration : nouvel onglet « Authentification » pour se connecter avec un annuaire LDAP (LDAP, LDAPS ou StartTLS), avec un profil classique, un profil spécifique, des champs personnalisables et un test des réglages.',
      },
      {
        category: 'Nouveauté',
        text: 'Quand le navigateur utilise une autre version que le serveur (page en cache, onglet resté ouvert), un message en bas de page propose de mettre à jour.',
      },
      {
        category: 'Nouveauté',
        text: 'Fenêtre d’un ticket : le bouton + du bloc « Avancement » ajoute des lignes libres, avec ou sans personne, et plusieurs lignes par personne si besoin.',
      },
      {
        category: 'Amélioration',
        text: 'Les sous-tâches disparaissent au profit des lignes d’avancement : celles existantes y sont reprises et comptent désormais dans la progression du ticket.',
      },
      {
        category: 'Amélioration',
        text: 'API : les routes /subtasks et /tickets/{id}/assignees/{userId} sont remplacées par /tickets/{id}/parts et /parts/{id}.',
      },
      {
        category: 'Correction',
        text: 'Éditeur de description : les icônes Gras et Italique s’affichent de nouveau.',
      },
    ],
  },
  {
    version: '1.10.0',
    date: '2026-11-03',
    changes: [
      {
        category: 'Nouveauté',
        text: 'Assistant IA : joignez des fichiers à vos questions (PDF, CSV, texte, JSON…) avec le trombone, en les glissant sur le panneau ou en les collant ; leur texte est lu par tous les modèles, et un PDF scanné est lu en images par un modèle avec vision.',
      },
    ],
  },
  {
    version: '1.9.0',
    date: '2026-11-03',
    changes: [
      { category: 'Nouveauté', text: 'Analyseur : dans « Reste à faire », les tickets ajoutés en cours de sprint font remonter les courbes réelle et idéale le jour de leur ajout, avec des barres qui comptent les ajouts (interrupteur « Tickets ajoutés », aussi dans le rapport PDF).' },
      { category: 'Amélioration', text: 'Fenêtre d’un ticket : sous « Livraison ciblée », une sélection rapide propose la version en cours et la prochaine livraison.' },
    ],
  },
  {
    version: '1.8.0',
    date: '2026-11-02',
    changes: [
      { category: 'Nouveauté', text: 'Ticket avec des sous-tickets : son avancement suit celui de ses sous-tickets (réglable dans l’Avancement du ticket, activé par défaut).' },
    ],
  },
  {
    version: '1.7.1',
    date: '2026-10-29',
    changes: [
      { category: 'Sécurité', text: 'Mise à jour de body-parser (2.4.0) : corrige un déni de service possible avec un corps de requête compressé.' },
      { category: 'Correction', text: 'Analyseur : le raccourci vers la version en cours ne chevauche plus le choix de la livraison.' },
      { category: 'Correction', text: 'Le bouton de l’assistant IA dans l’en-tête d’un ticket reprend l’icône du cerveau.' },
    ],
  },
  {
    version: '1.7.0',
    date: '2026-10-29',
    changes: [
      { category: 'Nouveauté', text: 'L’assistant IA s’ouvre par-dessus un ticket, avec un bouton dans l’en-tête du ticket ; il connaît le ticket ouvert.' },
      { category: 'Nouveauté', text: 'Analyseur : raccourci vers la version en cours (ou la prochaine) à côté du choix de la livraison.' },
      { category: 'Amélioration', text: 'Analyseur : la charge par personne détaille chaque colonne du Kanban, avec ses couleurs (aussi dans le rapport PDF).' },
      { category: 'Amélioration', text: 'Option du projet (activée par défaut) : les tickets terminés ne sont plus comptés dans « Non assigné » de la charge par personne.' },
      { category: 'Amélioration', text: 'Un ticket créé depuis une vue filtrée reprend la catégorie, la livraison et les personnes filtrées.' },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-10-26',
    changes: [
      { category: 'Nouveauté', text: 'Activités : commentez chaque évènement du journal, avec des mentions @ qui notifient les personnes.' },
      { category: 'Nouveauté', text: 'Réglages du projet : autoriser la création de composants et de choix de listes directement depuis les tickets.' },
      { category: 'Nouveauté', text: 'Analyseur : le burn-down affiche aussi, en orange, le reste à faire en comptant les tickets « À tester ».' },
      { category: 'Correction', text: 'Administration des utilisateurs : la dernière activité se met à jour même quand la session est réutilisée pendant des jours.' },
      { category: 'Correction', text: 'Bouton Suivre plus clair : « Suivre » pour s’abonner, « Suivi » une fois abonné et « Ne plus suivre » au survol.' },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-10-23',
    changes: [
      { category: 'Nouveauté', text: 'Réglages du projet, onglet Ticket : afficher ou masquer chaque champ des tickets (les valeurs sont conservées).' },
      { category: 'Nouveauté', text: 'Champs personnalisés des tickets : texte, nombre, date, liste, choix multiples, case à cocher, lien ou personne, avec leur libellé, affichables sur les cartes.' },
      { category: 'Nouveauté', text: 'Apparence : créez vos propres thèmes (couleur principale, surfaces, clair ou sombre, style) avec aperçu en direct.' },
      { category: 'Nouveauté', text: 'Apparence : choix des polices du texte, des titres et du code, et de la taille du texte.' },
      { category: 'Correction', text: 'Gantt : les mois, les semaines et les jours de l’en-tête ne se superposent plus.' },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-10-23',
    changes: [
      { category: 'Nouveauté', text: 'Sous-tickets rattachés à un ticket parent, comme les sous-tâches de Jira : de vrais tickets, visibles sur le Kanban.' },
      { category: 'Nouveauté', text: 'Assistant IA : voir chaque modification, l’annuler ou la réappliquer, ou se faire proposer les modifications pour les valider une à une.' },
      { category: 'Nouveauté', text: 'Assistant IA : historique des 50 dernières conversations, panneau élargissable et page dédiée à ouvrir dans un autre onglet.' },
      { category: 'Nouveauté', text: 'Administration IA : plusieurs fournisseurs, délai de réponse par fournisseur, tours de réflexion et de discussion maximum.' },
      { category: 'Nouveauté', text: 'Administration : onglet HTTP / HTTPS (certificats PEM ou PFX, redirection, HSTS, proxy inverse, certificat auto-signé), appliqué sans redémarrer.' },
      { category: 'Nouveauté', text: 'Réglages du projet : onglet Ticket, pour masquer l’avancement des tickets à 0 %.' },
      { category: 'Amélioration', text: 'Assistant IA : la réflexion est repliée et affiche sa dernière étape ; le raisonnement des modèles qui l’exposent y figure.' },
      { category: 'Amélioration', text: 'Bouton « M’assigner » au-dessus des assignés d’un ticket.' },
      { category: 'Amélioration', text: 'Les flèches de dépendances indiquent aussi les tickets hors de vue ou masqués par les filtres.' },
      { category: 'Amélioration', text: 'Cliquer sur l’avatar d’une personne connectée ouvre la vue ou le ticket qu’elle regarde.' },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-10-21',
    changes: [
      { category: 'Nouveauté', text: 'Assistant IA dans un panneau latéral : il connaît le projet ou le ticket ouvert, cherche partout et peut modifier les tickets si vous l’autorisez.' },
      { category: 'Nouveauté', text: 'Administration : onglet IA pour brancher un fournisseur compatible OpenAI v1 (URL, clé), détecter ses modèles, choisir ceux proposés et le modèle par défaut.' },
      { category: 'Nouveauté', text: 'Capacités par modèle : vision (images jointes), taille du contexte et niveaux de réflexion, choisis dans les réglages du panneau.' },
      { category: 'Sécurité', text: 'Nouvelles permissions IA, globales et par projet ; l’assistant n’a jamais plus de droits que la personne.' },
      { category: 'Correction', text: 'Les onglets Personnalisation, Maintenance, Sauvegardes et Installation ont la même mise en page que les autres.' },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-10-21',
    changes: [
      { category: 'Nouveauté', text: 'Description des tickets en Markdown, avec barre d’outils, formules mathématiques, diagrammes Mermaid et plein écran.' },
      { category: 'Nouveauté', text: 'Notifications : suivre un ticket, être prévenu quand on est assigné ou mentionné avec @.' },
      { category: 'Nouveauté', text: 'Menu du clic droit enrichi : titre, assignés, dates, priorité, livraison, colonne ou autre projet.' },
      { category: 'Nouveauté', text: 'Pièces jointes : liens web et liens vers un fichier ou un dossier du poste.' },
      { category: 'Nouveauté', text: 'Administration : nom et logo de l’application, message de maintenance à plusieurs niveaux.' },
      { category: 'Nouveauté', text: 'Export d’un projet en CSV ou en JSON depuis le clic droit sur la page des projets.' },
      { category: 'Nouveauté', text: 'Automatisations : colonnes comptées à 100 %, tri automatique par colonne, pastille d’échéance des livraisons.' },
      { category: 'Amélioration', text: 'Page des projets : avancement de la livraison en cours comparé au temps écoulé, lien vers la documentation de l’API.' },
      { category: 'Amélioration', text: 'Survoler « en ligne » affiche la liste de toutes les personnes connectées au projet.' },
      { category: 'Correction', text: 'Le Kanban défile dans une colonne pendant le glisser-déposer d’un ticket.' },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-10-20',
    changes: [
      { category: 'Nouveauté', text: 'Priorités de tickets, réglables par projet (nom, icône, couleur).' },
      { category: 'Nouveauté', text: 'Composants de tickets, configurables par projet.' },
      { category: 'Nouveauté', text: 'Sous-tâches dans les tickets, avec responsable et case à cocher.' },
      { category: 'Nouveauté', text: 'Dépendances entre tickets avec une raison (liste ou texte libre).' },
      { category: 'Nouveauté', text: 'Au survol d’une carte du Kanban, ses dépendances sont reliées et clignotent légèrement.' },
      { category: 'Nouveauté', text: 'Mentions « @ » de personnes et de tickets dans les descriptions et commentaires.' },
      { category: 'Nouveauté', text: 'Recherche globale (projets, tickets, utilisateurs) en haut de l’écran.' },
      { category: 'Nouveauté', text: "Page utilisateur avec le résumé de son activité." },
      { category: 'Nouveauté', text: "Indicateur d'inactivité discret des tickets, en points (automatisation du projet)." },
      { category: 'Nouveauté', text: 'Sauvegardes planifiées vers un dossier (ZIP, incrémentales, conservation façon Duplicati).' },
      { category: 'Nouveauté', text: 'Installation de FastBoard comme service démarré automatiquement.' },
      { category: 'Nouveauté', text: "Jetons d'API : nom d'affichage, réaffichage de la clé et prolongation." },
      { category: 'Amélioration', text: "Filtres par valeur dans les en-têtes des tableaux." },
      { category: 'Amélioration', text: "Choix de la version de l'analyseur dans une liste déroulante." },
      { category: 'Amélioration', text: "L'historique des tickets indique « via » le jeton d'API, comme l'activité." },
      { category: 'Correction', text: "Le filtre d'origine de l'activité distingue l'interface et l'API." },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-10-17',
    changes: [
      { category: 'Nouveauté', text: 'Première version : Kanban, liste, Gantt, analyseur et activité en temps réel.' },
      { category: 'Nouveauté', text: "Rôles et permissions, jetons d'API et documentation Swagger." },
      { category: 'Nouveauté', text: 'Pièces jointes, supervision, export PDF et interface en français et en anglais.' },
    ],
  },
];
