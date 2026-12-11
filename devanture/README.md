# Devanture

Le site de votre commerce, fait par vous, depuis votre téléphone. Premier métier : boulangerie. Deuxième : artisan / bricolage.

## Ce que fait cette première version

- **Inscription** du commerçant (e-mail + mot de passe), choix du **métier**. Le site arrive déjà rempli d’exemples adaptés.
- **Espace commerçant** pensé pour le téléphone (`/app`) avec 4 onglets :
  - **Demandes** : précommandes (boulangerie) ou demandes de devis / rendez-vous (artisan), avec bouton pour appeler le client.
  - **Produits** : ajouter, modifier, masquer, supprimer des produits et des offres (prix barré, date de fin), avec photo prise au téléphone.
  - **Mon site** : nom, phrase d’accueil, grande photo, téléphone, adresse, horaires, couleur, adresse du site, mise en pause.
  - **Compte** : période d’essai (14 jours), déconnexion.
- **Site public** de chaque commerçant à l’adresse `/s/nom-du-commerce`, avec offres, produits filtrables par catégorie, formulaire de précommande / devis, bouton « Appeler ».
- Bouton **Partager le lien** pour l’envoyer sur Messenger, WhatsApp, etc.

## Pas encore fait (prévu)

- Paiement de l’abonnement à 29,99 €/mois (Stripe). Le champ `plan` et la date de fin d’essai existent déjà dans la base.
- E-mail au commerçant à chaque nouvelle demande.
- Nom de domaine personnalisé (ex. `boulangerie-dupont.fr`) et sous-domaines.
- Mot de passe oublié.

## Lancer sur son ordinateur (pour un développeur)

Il faut Node 20+ et PostgreSQL.

```bash
cd devanture
npm install
DATABASE_URL=postgres://utilisateur:motdepasse@localhost:5432/devanture npm start
# puis ouvrir http://localhost:3000
npm test   # tests automatiques (même DATABASE_URL)
```

## Ajouter un métier

Tout est dans `templates.js` : copiez le bloc `artisan`, changez les textes, les exemples et la couleur. Il apparaît aussitôt à l’inscription.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `server.js` | Le serveur : comptes, API de l’espace commerçant, pages |
| `db.js` | Connexion à la base et création des tables |
| `templates.js` | Les modèles par métier |
| `render.js` | La page publique de chaque commerce |
| `public/` | Page d’accueil, inscription/connexion, espace commerçant |

Les photos sont réduites dans le téléphone avant l’envoi puis rangées dans la base de données, pour ne rien perdre quand Render redémarre.
