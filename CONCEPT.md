# Tournée v2 · conception

Une application pour distribuer dans **toutes les boîtes aux lettres d'une zone** (commune, arrondissement ou circonscription législative), n'importe où en France métropolitaine. Elle dit où aller d'abord, marque les rues au fil de la marche et rend la progression gratifiante.

Tramoyes (Ain, 2e circonscription) sert de commune témoin : ses données sont embarquées et tout y est testé.

---

## 1. Ce que fait l'application

| Besoin | Réponse |
|---|---|
| Choisir sa zone | Département → circonscription → commune. Paris, Lyon et Marseille se choisissent par **arrondissement**. Une commune partagée entre plusieurs circonscriptions (Toulouse, Aix-en-Provence…) affiche la part de ses ménages dans chacune, et l'on ne charge que sa partie. |
| Savoir où aller d'abord | Chaque tronçon de ~80 m reçoit un nombre estimé de boîtes. Les tronçons sont classés par **boîtes par 100 m** : **Priorité 1** (rose) = les rues qui donnent 60 % des boîtes, **Priorité 2** (orange) = les 30 % suivants, **Bonus** (bleu) = l'habitat dispersé. Les voies sans bâtiment sont en pointillés gris. |
| Se garer | Un « P » sur chaque parking connu d'OpenStreetMap (pas les places une à une). |
| Panneaux d'affichage libre | Appui long sur la carte pour en poser un ; un toucher le marque couvert. |
| Avancer sans y penser | GPS : un tronçon passe au vert dès que 60 % de sa longueur a été longée (précision ≤ 40 m). Dans l'APK, le suivi continue écran éteint. |
| Rester motivé | Anneau d'avancement, « +12 boîtes » qui s'envolent, son et vibration, célébrations (rue terminée, priorité terminée, commune à 100 %), niveaux, série de jours, badges. |

Ordre de grandeur à Tramoyes : **5,4 km de rues en Priorité 1 = 59 % des boîtes ; 11,5 km = 88 %**, sur 58 km de voies au total.

---

## 2. Données

Toutes ouvertes, toutes françaises ou OpenStreetMap.

| Donnée | Source | Comment elle arrive |
|---|---|---|
| Communes, arrondissements, populations | INSEE, Code officiel géographique 2026 + populations de référence 2023 | Pré-calculé : `web-v2/data/index/<dep>.json` |
| Circonscriptions législatives | INSEE, contours simplifiés (découpage en vigueur depuis 2012, fichier 2022) | Pré-calculé dans l'index |
| **Ménages** (≈ boîtes aux lettres) | INSEE, Filosofi 2021, carreaux de 200 m, avec la part en habitat collectif | Pré-calculé : `web-v2/data/grid/<dep>.json` (55 Mo pour la métropole) |
| Rues, bâtiments, parkings, lieux-dits, contour communal | OpenStreetMap via l'API Overpass | **À la demande**, depuis le téléphone, puis gardé hors connexion (IndexedDB) |
| Fond de carte | Tuiles OpenStreetMap (tile.openstreetmap.org) | En ligne, mis en cache par le service worker |

Scripts de préparation (Python) dans `tools/` : `build_grid.py`, `build_index.py`, `build_pack_overture.py` (paquet témoin depuis Overture Maps).

### Comment une commune partagée est découpée
Chaque carreau INSEE est placé dans sa circonscription. Une commune de plus de 9 000 habitants dont au moins 5 % des ménages tombent dans une autre circonscription est marquée « partagée ». Paris, Lyon et Marseille sont rattachées à toutes les circonscriptions de leurs arrondissements.

### Comment les ménages sont posés sur les rues
1. Chaque bâtiment est rattaché au tronçon le plus proche (≤ 60 m).
2. Les ménages d'un carreau de 200 m sont répartis entre les tronçons au prorata des bâtiments du carreau qui leur sont rattachés.
3. Un carreau sans bâtiment connu va au tronçon le plus proche (≤ 150 m).

---

## 3. Architecture

```
web-v2/            application (HTML/JS sans framework, Leaflet)
  engine.js        moteur pur : OSM brut + carreaux INSEE → tronçons priorisés (testable dans Node)
  app.js           interface, GPS, gamification, stockage local
  data/index/      sélecteur national (6 Mo)
  data/grid/       ménages par carreau (55 Mo)
  data/packs/      communes embarquées (Tramoyes)
tools/             préparation des données
www/               v1 (Tramoyes seule), celle de l'APK actuel
```

* **Aucun serveur.** Site statique (GitHub Pages) + application Android (Capacitor). La progression vit sur le téléphone ; un code de sauvegarde permet de la transférer.
* **Hors connexion** une fois la commune chargée : rues dans IndexedDB, application et tuiles dans le cache du service worker.
* Le moteur ne dépend pas de l'interface : il pourra tourner côté serveur le jour où l'on voudra pré-calculer des communes.

---

## 4. Interface

Inspiration : le « Liquid Glass » d'iOS. Carte plein écran sombre, et par-dessus des éléments de verre flottants : flou fort, bordure lumineuse en dégradé, reflet spéculaire, coins très arrondis.

* En haut : la zone (« Ain · 2e circonscription / Tramoyes › ») et l'anneau d'avancement en boîtes.
* À droite : densité INSEE, parkings, recadrer, thème.
* En bas : barre d'onglets en capsule avec un **orbe GPS** au centre (bleu = inactif, vert qui respire = actif).
* Feuilles en verre qui flottent au-dessus de la barre : Priorités, Panneaux, Profil, Communes.
* Couleurs système Apple : rose `#ff375f`, orange `#ff9f0a`, cyan `#64d2ff`, vert `#30d158`.

---

## 5. Limites connues

* **Le chargement OpenStreetMap n'a pas encore été testé en conditions réelles.** Le format a été validé avec des données équivalentes, mais pas la requête Overpass sur le réseau.
* **Contours de circonscription simplifiés** (avertissement INSEE) : près d'une limite, une rue peut tomber du mauvais côté. Il faudrait le contour officiel détaillé, construit à partir des cantons et des décrets.
* **INSEE et ménages** : les carreaux de moins de 11 ménages sont imputés. Un ménage n'est pas exactement une boîte aux lettres (résidences secondaires, logements vacants, commerces).
* **Overpass** est un service gratuit et partagé : une grande commune (Toulouse entière) peut être lente ou refusée. Le découpage par circonscription ou par arrondissement limite le problème.
* **Tuiles OpenStreetMap** : gratuites, sans clé, pour un usage modéré (politique d’usage OSMF). CARTO exige désormais une clé API (tuiles filigranées sinon). Au-delà de quelques utilisateurs, passer à un fournisseur dédié ou à des tuiles auto-hébergées.
* **Panneaux d'affichage libre** : saisis à la main pour l'instant ; il n'existe pas de jeu national ouvert.

---

## 6. Feuille de route

1. **v2 (fait)** : sélecteur national, priorités INSEE, parkings, panneaux, GPS, gamification, Liquid Glass, Tramoyes embarquée.
2. **v2.1** : APK de la v2 ; test sur téléphone réel (USB via le portable), dont le chargement Overpass d'une grande ville ; mode « tournée suggérée » (enchaînement des rues P1 le plus court).
3. **v3 · équipes** : plusieurs personnes sur une même zone, rues partagées en temps réel, répartition des secteurs. Demande un petit serveur et une vraie réflexion RGPD (positions de personnes).
4. **v3.1** : import des listes de panneaux des mairies, photos de preuve, export d'un compte rendu (PDF) par commune ou par circonscription.

## 7. Questions ouvertes

* Usage solo ou en équipe ? C'est ce qui décide s'il faut un serveur.
* Pour quelle élection (législatives, municipales) ? Le découpage par défaut en dépend.
* Faut-il distinguer les immeubles (une seule entrée, beaucoup de boîtes, parfois un digicode) ? La part de ménages en collectif est déjà dans les données.
