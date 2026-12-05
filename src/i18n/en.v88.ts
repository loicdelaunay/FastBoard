/** Textes ajoutés en 2.61.0 : création des comptes (Administration → Authentification) et inscription. */
export const enV88: Record<string, string> = {
  'Les deux mots de passe ne correspondent pas.': 'The two passwords do not match.',
  'Créer votre compte': 'Create your account',
  'Prénom Nom': 'First Last',
  '8 caractères au moins.': 'At least 8 characters.',
  'Confirmer le mot de passe': 'Confirm password',
  'Créer mon compte': 'Create my account',
  'Vous avez déjà un compte ?': 'Already have an account?',
  'Pas encore de compte ?': 'No account yet?',
  'Créer un compte': 'Create an account',
  'Création des comptes': 'Account creation',
  'Les nouvelles personnes peuvent-elles créer leur compte elles-mêmes ?': 'Can new people create their own account?',
  'Un administrateur crée les comptes (Administration → Utilisateurs). Avec l’annuaire, seules les personnes qui ont déjà un compte se connectent.':
    'An administrator creates accounts (Administration → Users). With the directory, only people who already have an account can sign in.',
  'LDAP seulement': 'LDAP only',
  'Une personne reconnue par l’annuaire LDAP reçoit un compte à sa première connexion. Pas d’inscription sur la page de connexion.':
    'A person recognized by the LDAP directory gets an account at their first sign-in. No sign-up on the login page.',
  'Inscription ouverte': 'Open sign-up',
  'Chacun peut créer son compte depuis la page de connexion, et les personnes de l’annuaire en reçoivent un à leur première connexion.':
    'Anyone can create their account from the login page, and people in the directory get one at their first sign-in.',
  'La connexion LDAP n’est pas activée : personne ne recevra de compte tant qu’elle ne l’est pas.': 'LDAP sign-in is not enabled: nobody will get an account until it is.',
  'Rôle des comptes créés par inscription': 'Role of accounts created by sign-up',
  'Jamais un rôle qui donne tous les droits.': 'Never a role that grants every permission.',
  'Domaines d’adresse e-mail acceptés': 'Accepted email domains',
  'exemple.fr, filiale.exemple.fr': 'example.com, branch.example.com',
  'Séparés par des virgules ; leurs sous-domaines sont acceptés. Vide : toutes les adresses.': 'Comma-separated; their subdomains are accepted. Empty: every address.',
  'Sans domaine, toute personne qui peut ouvrir la page de connexion peut se créer un compte.': 'Without a domain, anyone who can open the login page can create an account.',
  'Création des comptes sur « Non » : seules les personnes qui ont déjà un compte FastBoard se connectent avec l’annuaire.':
    'Account creation is set to “No”: only people who already have a FastBoard account can sign in with the directory.',
  'Pour les comptes créés à la première connexion, selon la création des comptes (plus haut). Le mot de passe reste dans l’annuaire : FastBoard ne l’enregistre jamais.':
    'For accounts created at first sign-in, depending on account creation (above). The password stays in the directory: FastBoard never stores it.',
  'Administration → Authentification : nouveau réglage « Création des comptes ». « Non » (par défaut) : un administrateur crée les comptes ; « LDAP seulement » : les personnes de l’annuaire reçoivent un compte à leur première connexion ; « Inscription ouverte » : chacun crée son compte depuis la page de connexion, avec le rôle choisi et, au besoin, des domaines d’adresse e-mail imposés.':
    'Administration → Authentication: new “Account creation” setting. “No” (default): an administrator creates accounts; “LDAP only”: people in the directory get an account at their first sign-in; “Open sign-up”: anyone creates their account from the login page, with the chosen role and, if needed, required email domains.',
  'Un site qui utilisait déjà la connexion LDAP garde la création des comptes à la première connexion (« LDAP seulement »).':
    'A site that already used LDAP sign-in keeps account creation at first sign-in (“LDAP only”).',
};
