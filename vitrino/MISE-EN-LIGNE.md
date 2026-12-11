# Mettre Vitrino en ligne et le faire tourner

Guide en français simple, pas besoin d’être développeur.

## 1. Première mise en ligne sur Render (10 minutes)

1. Fusionnez la pull request sur GitHub.
2. Sur [dashboard.render.com](https://dashboard.render.com) : **New** → **Blueprint** → choisissez le dépôt `no-l` → **Apply**.
3. Render vous demande deux valeurs :
   - `ADMIN_EMAILS` : **votre** adresse e-mail. Ce compte aura accès à l’administration.
   - `APP_URL` : laissez vide pour l’instant (à remplir quand vous aurez `vitrino.fr`, par ex. `https://vitrino.fr`).
4. Attendez 5 minutes. Votre service est en ligne sur `https://vitrino-xxxx.onrender.com`.
5. Allez sur `/inscription` et créez votre compte **avec l’e-mail mis dans `ADMIN_EMAILS`**. Dans « Compte », un bouton **Administration** apparaît.

## 2. Les deux façons d’avoir un client

**A. Le client se débrouille seul (Essentiel)** : il va sur votre page d’accueil → « Créer mon site ».

**B. On crée pour lui (Accompagné)** :
1. Dans **Administration**, copiez le lien « on crée votre site pour vous » (`…/demarrer`) et envoyez-le par SMS ou Messenger.
2. Le client remplit le formulaire sur son téléphone et envoie ses photos.
3. Son dossier apparaît dans l’Administration avec le badge « Dossier envoyé par le client ».
4. Cliquez sur **Modifier son site** : vous voyez ses infos et ses photos. Ajoutez ses prestations (bouton « Choisir parmi mes photos »), puis cochez « Site visible par les clients ».
5. Appelez-le pour lui montrer, puis cliquez **Envoyer le lien d’activation** : il choisit son mot de passe et retrouve son espace.

Vous pouvez aussi créer un site directement depuis l’Administration (« Créer un site pour un client ») pendant un rendez-vous.

## 3. Brancher le nom de domaine d’un client (ex. `coiffure-martin.fr`)

1. **OVH** : achetez le domaine (un `.fr` coûte environ 5 € HT la 1re année, puis environ 8 € HT par an).
2. **Render** : ouvrez le service `vitrino` → **Settings** → **Custom Domains** → **Add Custom Domain** → tapez `coiffure-martin.fr` (Render ajoute aussi `www` tout seul). Render affiche les enregistrements DNS à créer.
3. **OVH** : dans la **Zone DNS** du domaine, supprimez les anciens enregistrements A, AAAA et CNAME de `coiffure-martin.fr` et de `www`, puis ajoutez ceux que Render indique (un enregistrement **A** pour `coiffure-martin.fr`, un **CNAME** `www` vers `vitrino-xxxx.onrender.com`).
4. **Render** : cliquez **Verify** (attendez quelques minutes si besoin). Le cadenas HTTPS est créé automatiquement.
5. **Vitrino** : dans l’Administration, tapez `coiffure-martin.fr` dans la case du client et cliquez **Brancher le domaine**.

C’est tout : `coiffure-martin.fr` affiche directement le site du client, et l’ancienne adresse `/s/…` y redirige.

## 4. Combien ça coûte (pour 10 à 40 clients)

| Poste | Prix |
| --- | --- |
| Serveur Render « Starter » (ne s’endort jamais) | 7 $/mois |
| Base de données Render « Basic 256 Mo » + 5 Go | 6 $ + 1,50 $/mois |
| Domaines branchés sur Render (2 inclus, puis 0,25 $ l’un) | 0 à 10 $/mois |
| Trafic au-delà de 5 Go inclus (0,15 $ le Go) | 0 à 3 $/mois |
| **Total hébergement** | **environ 15 à 25 $/mois** |
| Domaine OVH de chaque client | environ 0,70 € par mois et par client |

Avec 40 clients à 29,99 €, cela fait environ 1 200 € par mois de recettes pour environ 50 € de frais techniques.

## 5. Sécurité des données

- La base payante de Render a des **sauvegardes automatiques** : on peut revenir à n’importe quel moment des **3 derniers jours** (Recovery dans le tableau de bord de la base).
- Les photos sont rangées **dans la base de données**, donc elles sont sauvegardées avec le reste et ne disparaissent pas quand le serveur redémarre.
- Par précaution, une fois par mois : base `vitrino-db` → **Recovery** → **Export** pour garder une copie chez vous.

## 6. Jusqu’où ça tient, et quand passer à la suite

Cette version tient facilement **40 à 100 commerces** sans rien changer. Les signaux qu’il est temps de recruter un développeur :

- plus de 100 clients, ou plus de 5 Go de photos (il faudra stocker les photos ailleurs, par ex. Cloudflare R2) ;
- plus de 15 domaines à brancher à la main chaque mois (on automatise via l’API Render) ;
- besoin du paiement en ligne (Stripe), des e-mails automatiques ou d’un SMS au commerçant à chaque demande.
