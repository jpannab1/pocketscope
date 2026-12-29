# PocketScope 1.2.2

© FR84jp — la version Android de RadioScope.

PocketScope est une **appli web installable** : elle s'ouvre dans Chrome pour Android et s'ajoute en icône sur l'écran d'accueil, comme une vraie appli. Elle contient :

- **💬 Messages** : canaux et messages privés MeshCore par ton module en Bluetooth (T1000-E…), envoi de messages, gestion des canaux du module (#mot-dièse, privés : créer, rejoindre, renommer, copier la clé, supprimer), bouton Actualiser.
- **📍 Nœuds** : liste (type, distance, cap, sauts, dernière annonce) et carte OpenStreetMap. Un appui sur un nœud ouvre ses actions : message privé, connexion à un relais ou un salon, console d'administration, état, télémétrie, chemin (chercher, tracer, oublier), partager, copier sa carte, supprimer.
- **⚙ Module** : nom, position (avec le GPS du téléphone), radio (préréglages), puissance, options, télémétrie, code PIN Bluetooth, heure, état (batterie, bruit de fond, temps d'antenne…), annonces, import et export de contact, redémarrage, remise à zéro, console.
- **🗂 BBS** : le même serveur BBS que RadioScope (bulletins et courrier par messages privés), avec l'option « Garder l'écran allumé ».
- **🛰 Satellites** : prochains passages sur 24 h, position en direct (azimut, élévation, distance), fréquences corrigées de l'effet Doppler, tracé du passage et carte avec la trace et la zone de couverture. Position par locator ou par le GPS du téléphone.
- **☀ Propagation** : flux solaire et indice Kp (NOAA), lever et coucher du soleil, état des bandes HF maintenant et sur 24 h (même modèle que RadioScope).

Thème clair par défaut, sombre avec le bouton ☾ en haut à droite. L'appli marche aussi sans Internet, sauf la carte (les zones déjà vues restent en mémoire), les orbites et les données solaires (les dernières reçues sont gardées).

## Nouveautés de la 1.2.2

- Un nœud n'est grisé qu'après 3 jours de silence (avant : 24 h), car un relais ne s'annonce à tout le réseau que toutes les 47 h par défaut.
- Un relais est aussi noté comme entendu quand il répète un message ou qu'il répond à une commande.

## Nouveautés de la 1.2.1

- Un nœud n'est plus grisé à tort quand son horloge est fausse : l'appli utilise l'heure où le module l'a entendu.
- « ⚠ horloge fausse » s'affiche dans la liste et dans la fiche du nœud.
- La position d'un nœud à l'horloge fausse est lue directement dans son annonce quand le module ne l'a pas.

## Nouveautés de la 1.2

- Nouvel onglet **＃ Canaux**, tout à gauche :
  - **Canaux entendus** : l'appli écoute le réseau et reconnaît les canaux publics (#mot-dièse) où quelqu'un parle, avec le dernier message. Un bouton les ajoute au module. Elle essaie environ 6000 noms (villes, départements, régions, thèmes) ; on peut en essayer d'autres. Les canaux privés ne peuvent pas être lus, ils sont seulement comptés.
  - **Ajouter un canal** : recherche par ville, département ou thème, suggestions selon le département, canaux privés.
  - **Mes canaux** : pour chacun, choix de la région où partent les messages (France, région, département).
- Sur PC et tablette, les onglets sont à gauche de l'écran.
- Correction : nombre de relais faux dans les messages quand le réseau utilise des codes de 2 ou 3 octets.

## Nouveautés de la 1.1.1

- Le numéro de version s'affiche en haut à gauche, à côté du nom.

## Nouveautés de la 1.1

- Un appui sur un répéteur ou un utilisateur (liste ou carte) affiche sa **distance en km**, son cap, et la **route** : chaque relais traversé, les km de chaque étape, la longueur totale et une petite carte.
- « Chercher la route » interroge le réseau ; « Voir la route en grand » la trace sur la carte des nœuds ; « Y aller en voiture » ouvre Google Maps.
- Mises à jour : l'appli les télécharge seule et affiche « Nouvelle version prête ». Numéro de version et bouton « Chercher une mise à jour » en bas de l'onglet Module.
- Correction : nombre de relais faux quand le réseau utilise des codes de 2 ou 3 octets.

## Mettre l'appli en ligne (une seule fois)

Le Bluetooth dans le navigateur n'est autorisé que sur une adresse **https://**. Le plus simple et gratuit : **GitHub Pages**.

1. Crée un compte sur github.com si tu n'en as pas.
2. Crée un dépôt (« New repository ») nommé par exemple `pocketscope`, public.
3. Dans le dépôt : « Add file » > « Upload files », et dépose **tout le contenu** de ce dossier (index.html, les dossiers css, js, vendor, icons, etc.). Valide (« Commit changes »).
4. « Settings » > « Pages » : Source « Deploy from a branch », branche `main`, dossier `/ (root)`, « Save ».
5. Une minute plus tard, l'appli est à l'adresse `https://ton-nom.github.io/pocketscope/`.

Autre possibilité si ta Home Assistant est joignable en https depuis l'extérieur : copie le dossier dans `config/www/pocketscope/` et ouvre `https://ton-adresse/local/pocketscope/index.html`.

## Installer sur le téléphone

1. Ouvre l'adresse dans **Chrome** sur le téléphone.
2. Menu ⋮ > **« Ajouter à l'écran d'accueil »** (ou « Installer l'application »).
3. L'icône PocketScope apparaît : ouvre-la comme une appli.

## Connecter le module MeshCore

1. Ferme l'appli MeshCore du téléphone (déconnecte-la du module) : le module ne parle qu'à un seul appareil à la fois.
2. Active le Bluetooth et la localisation du téléphone (Android en a besoin pour chercher les appareils Bluetooth).
3. Dans PocketScope : bouton **« 🔵 Connecter »** en haut, choisis ton module (« MeshCore-… »).
4. La première fois, Android demande le **code PIN** du module (souvent 123456) : c'est l'appairage, fait une fois pour toutes.

## Limites

- Android met en pause les applis web en arrière-plan : pour le **BBS**, laisse PocketScope ouvert au premier plan, coche « Garder l'écran allumé » et branche le téléphone. Pour un BBS permanent, un module avec le micrologiciel MeshCore « Room Server » reste la vraie solution.
- Pas de récepteur SDR dans cette version (la clé RTL-SDR reste sur RadioScope pour Windows).
- Les canaux « écoutés seulement » (sans être dans le module) et la liste des trames radio brutes sont seulement dans RadioScope pour Windows.
- Les préréglages radio sont donnés à titre indicatif : vérifie les réglages de ton réseau local avant de changer.

## Logiciels utilisés

- Noms des communes : @etalab/decoupage-administratif — licence MIT, données INSEE.
- Leaflet (carte) — licence BSD-2, voir `vendor/leaflet/LICENSE.txt`.
- satellite.js (calcul des orbites SGP4) — licence MIT, voir `vendor/satellite-LICENSE.txt`.
- Fonds de carte © contributeurs OpenStreetMap ; données solaires NOAA SWPC ; orbites CelesTrak.

## 1.3.0 — connexion automatique au T1000-E

- PocketScope mémorise le dernier module connecté.
- **Après une coupure** (hors de portée, module redémarré…), il se reconnecte tout seul : nouvel essai après 3 s, puis 6, 12… jusqu'à 1 min,
  et tout de suite quand on revient dans l'appli.
- **Au démarrage**, il se connecte sans passer par le sélecteur si Chrome sait retrouver les modules déjà autorisés.
  Sur certains Chrome Android, il faut l'activer une fois : `chrome://flags` → « Web Bluetooth new permissions backend » → Enabled → relancer Chrome.
- Le bouton en haut affiche le nom du module ; le toucher pendant la connexion = déconnexion volontaire (plus d'essais automatiques jusqu'au prochain « Connecter »).
- Réglage : onglet Module › Application › « Connexion automatique au module ».
