# Tournée boîtes aux lettres – Tramoyes

Carte de la commune de Tramoyes (01390) découpée en tronçons de rue d'environ 80 m.
Chaque tronçon passe du rouge au vert quand vous y êtes passé : automatiquement grâce au GPS, ou en le touchant.

## Deux façons de l'utiliser sur Android

**1. L'application web (rien à installer)**
Ouvrez l'adresse GitHub Pages du dépôt dans Chrome, puis menu ⋮ → « Ajouter à l'écran d'accueil ».
Le GPS fonctionne tant que l'écran reste allumé (la page empêche la mise en veille).

**2. L'application Android (APK) : suivi écran éteint**
Onglet « Releases » du dépôt → `tournee-tramoyes.apk`, à télécharger depuis le téléphone.
À l'ouverture, Android demande d'autoriser l'installation depuis Chrome, puis la localisation et les notifications.
Une notification « Suivi de tournée » reste affichée pendant le suivi : c'est elle qui permet au GPS de continuer téléphone en poche.
Si Android coupe le suivi au bout de quelques minutes : Paramètres → Applications → Tournée Tramoyes → Batterie → « Sans restriction ».

## Reprendre l'avancement fait ailleurs
Sur la carte claude.ai ou un autre téléphone : Menu → Copier le code. Dans l'application : Menu → Restaurer un code.

## Données
Rues, bâtiments, adresses et lieux-dits : OpenStreetMap via Overture Maps (décembre 2026). Limite communale : geo.api.gouv.fr.
Fond de carte : © OpenStreetMap (tile.openstreetmap.org).

## Note technique
`signing/tournee.keystore` signe l'APK pour que chaque nouvelle version s'installe par-dessus la précédente sans perdre l'avancement.
C'est une clé jetable propre à cette appli personnelle ; ne la réutilisez pas pour autre chose.

## Version 2 (expérimentale) : toute la France
Dossier `web-v2/`, servi à l'adresse `/v2/` du site. Choix département → circonscription → commune, rues classées par priorité selon les ménages INSEE, parkings, panneaux d'affichage libre, progression gamifiée. Voir [CONCEPT.md](CONCEPT.md).
L'APK actuel reste la v1 (Tramoyes seule) tant que la v2 n'a pas été testée sur téléphone.
