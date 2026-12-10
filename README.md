# BATI MARKET

Plateforme e-commerce de matériaux de construction, quincaillerie et outillage (marché béninois, extensible).
Phase 1 (MVP commercial) complète, avec une partie des fonctions de la phase 2 et les fondations de la phase 3.

- **Backend** : Node.js 20+, Express, PostgreSQL (compatible Supabase), validation `zod`, PDF `pdfkit`
- **Frontend** : React 19 + Vite, mobile-first (bleu profond / orange), servi par le même serveur en production
- **Un seul service à déployer** (Render) + une base PostgreSQL (Supabase)

## Structure

```
server/   API, services métier, migrations SQL, seed, tests
  migrations/   schéma PostgreSQL (001 schéma, 002 ancien prix, 003 médias)
  src/services/ commandes, stocks, prix, paiements, PDF
  src/providers/ CinetPay, PayDunya (+ fournisseur de test, chargé uniquement si NODE_ENV=test)
  src/routes/   auth, catalogue, boutique (panier/commandes/devis/paiements), administration
  tests/        suite automatisée (30 tests)
web/      application React (boutique, espace client, espace pro, administration)
render.yaml   déploiement Render
```

## Lancer en local

Prérequis : Node 20+, PostgreSQL 14+.

```bash
createdb batimarket
cp .env.example server/.env     # adapter DATABASE_URL, JWT_SECRET (en dev, des valeurs par défaut existent)
npm run install:all
npm run seed:demo               # schéma + 55 produits d'exemple + comptes de test
npm run dev:api                 # http://localhost:4000
npm run dev:web                 # http://localhost:5173 (proxy vers l'API)
```

Comptes de test créés par `seed:demo` (développement uniquement) :

| Rôle | E-mail | Mot de passe |
|---|---|---|
| Administrateur | admin@batimarket.test | Admin1234 |
| Gestionnaire | manager@batimarket.test | Demo1234 |
| Livreur | livreur@batimarket.test | Demo1234 |
| Client | client@batimarket.test | Demo1234 |
| Professionnel (validé) | pro@batimarket.test | Demo1234 |

Ne lancez **jamais** `seed:demo` sur la base de production.

## Tests

```bash
createdb batimarket_test
npm test        # TEST_DATABASE_URL pour une autre base ; la base de test est réinitialisée à chaque exécution
```

Les 30 tests couvrent : inscription et verrouillage de compte, CSRF, permissions, recherche/filtres, prix pro/gros/dégressifs,
calcul de commande, **absence de survente en concurrence**, webhooks (signature invalide, montant incohérent, rejeu), facture/reçu PDF,
cycle de livraison avec code client, annulation et expiration, remboursements, réconciliation, acompte/solde, devis complet, stocks et administration.

## Déploiement : Supabase + Render

1. **Supabase** : créez un projet. Dans *Project Settings → Database → Connection string*, copiez l'URL **Session pooler** (port 5432) : ce sera `DATABASE_URL`.
   Les migrations s'appliquent toutes seules au démarrage ; elles activent la sécurité par ligne (RLS) sur toutes les tables, l'API publique de Supabase n'a donc aucun accès aux données : tout passe par le serveur.
2. **GitHub** : poussez ce dépôt.
3. **Render** : *New → Blueprint*, choisissez le dépôt (le fichier `render.yaml` est détecté). Renseignez les variables marquées « à saisir » :
   `DATABASE_URL`, `PUBLIC_URL` et `API_URL` (l'adresse `https://….onrender.com` du service), `CORS_ORIGINS` (même adresse), `ADMIN_EMAIL`, `ADMIN_PASSWORD`.
   `JWT_SECRET` est généré automatiquement.
4. Au premier démarrage, le serveur applique les migrations, crée le vendeur « BATI MARKET », deux entrepôts et le compte administrateur.
5. Connectez-vous sur `/connexion` avec `ADMIN_EMAIL`, puis dans l'administration : créez vos **catégories, produits, zones de livraison, transporteurs et entrepôts** (le catalogue de démonstration n'est pas chargé en production).

### Activer les paiements en ligne

Aucune confirmation de paiement n'est jamais simulée. Tant qu'aucune clé n'est renseignée, la commande reste « en attente de paiement » et le personnel peut enregistrer
un encaissement réel (espèces, virement, Mobile Money reçu) depuis *Administration → Commandes*.

- **CinetPay** : renseignez `CINETPAY_API_KEY`, `CINETPAY_SITE_ID`, `CINETPAY_SECRET_KEY`. URL de notification à déclarer : `https://VOTRE-APP/api/payments/webhook/cinetpay`
- **PayDunya** : renseignez `PAYDUNYA_MASTER_KEY`, `PAYDUNYA_PRIVATE_KEY`, `PAYDUNYA_TOKEN` (`PAYDUNYA_MODE=live` en production). Callback : `https://VOTRE-APP/api/payments/webhook/paydunya`

Fonctionnement : chaque webhook est journalisé, sa signature est vérifiée, puis le serveur **interroge l'API du prestataire** pour confirmer statut et montant avant de marquer la commande payée.
Le retour du client sur le site déclenche aussi cette confirmation, sans attendre le webhook.

## Règles métier principales

- Montants en FCFA entiers (aucun arrondi flottant). Prix recalculés côté serveur : public → professionnel (compte validé) → gros → paliers de quantité, le plus bas applicable.
- Stock : réservé à la validation de la commande (mise à jour atomique, impossible d'aller sous zéro), sorti à l'expédition, libéré à l'annulation, à l'expiration (24 h sans paiement) ou au remboursement.
- Commandes : 11 statuts, transitions contrôlées. Expédition impossible sans transporteur affecté et sans solde réglé. Livraison confirmée par un **code remis au client**.
- Paiements : intégral, acompte (comptes pro) puis solde, reçus PDF, facture PDF, grand livre (`ledger_entries`) et **réconciliation** (Administration → Paiements).
- Devis : demande avec pièces jointes → chiffrage → envoi → PDF → acceptation = commande aux prix figés.
- Sécurité : mots de passe bcrypt, cookie de session httpOnly, en-tête anti-CSRF, limitation de débit, verrouillage après 5 échecs, rôles et permissions, journal d'audit des opérations sensibles, en-têtes de sécurité (helmet/CSP), exports CSV protégés contre l'injection de formules.

## Ce qui n'est pas encore branché

- **E-mail et SMS** : les notifications sont enregistrées et visibles dans l'espace client (cloche « Mon compte »). Aucun fournisseur d'e-mail/SMS n'est connecté.
- **Paiements CinetPay / PayDunya** : le code suit leur documentation mais n'a pas pu être testé contre leurs serveurs (pas de compte marchand). Faites un paiement test en bac à sable avant d'ouvrir au public.
- **Remboursements** : enregistrés et tracés par la plateforme ; le virement d'argent au client reste une opération manuelle.
- **Photos** : le catalogue de démonstration utilise des visuels illustrés générés. Téléversez vos vraies photos produit dans *Administration → Produits → Modifier → Images* (stockées dans PostgreSQL).
- **Marketplace (phase 3)** : le modèle prépare vendeurs, commissions et reversements (tables `vendors`, `ledger_entries`, commission par ligne de commande), mais il n'y a pas encore d'interface vendeur.
- **Fidélité** : les points sont gagnés à chaque livraison ; leur utilisation comme remise n'est pas encore proposée. Le parrainage enregistre le parrain sans récompense automatique.
- **Multi-pays / multi-devises / multi-langues (phase 4)** : non traité.
- Les prix et le stock du catalogue de démonstration sont indicatifs.

## Sauvegardes

Supabase réalise des sauvegardes quotidiennes (selon l'offre). Pour une copie manuelle : `pg_dump "$DATABASE_URL" > sauvegarde.sql`. Les images téléversées sont dans la base, donc incluses.
