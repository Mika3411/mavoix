# Plan partie B : chiffrement de bout en bout et hébergement en Europe

Rédigé le 10 décembre 2026. Rien n'est encore codé : ce document sert à valider la démarche avant de toucher au code.

## Le but

1. **Le serveur ne peut plus lire** ni les messages, ni les appels, ni le prénom de la personne. Il transmet seulement des données chiffrées.
2. **Tout est hébergé en Europe.**
3. Ma Voix devient **présentable à des établissements** (préparation de Ma Voix Pro).

Règle absolue pendant tout le chantier : **un appel à l'aidant ne doit jamais être perdu.** Si un message ne peut pas être déchiffré, l'alarme sonne quand même, avec un texte neutre (« Ma Voix vous appelle »).

## Ce qui se passe aujourd'hui

- Le lien aidant contient un **canal** et une **clé secrète**. Ma Voix, l'appli Aidant, la Pédale et le bouton d'alarme du Clavier envoient cette clé **en entier** au serveur à chaque appel ou message (`server/caregiver/access.js`).
- Le serveur reçoit le texte **en clair** : messages, audio, prénom, message de l'appel.
- Il fabrique lui-même le « dernier message non lu » joint à l'appel (`server/caregiver/alerts.js`).
- Les notifications Firebase contiennent le prénom et le texte en clair (`server/caregiver-push.js`) : Google peut les lire.
- Hébergement : serveur Render aux **États-Unis** (Oregon), base Supabase à **Londres**, site sur Netlify, notifications par Google Firebase.

## Le principe du chiffrement

- La clé secrète du lien est déjà partagée entre la personne et son aidant. Chaque appareil en tirera **deux clés différentes** :
  - une **empreinte d'accès**, envoyée au serveur pour prouver qu'on a le droit d'écrire dans ce canal. C'est exactement l'empreinte que le serveur calcule déjà aujourd'hui, donc les anciens et les nouveaux appareils tombent dans le même canal ;
  - une **clé de chiffrement**, qui **ne quitte jamais l'appareil**.
- Méthode : la **même que la liaison des appareils**, déjà en service (AES-256 avec contrôle HMAC, dans `src/features/sync/linkCrypto.ts` et `ClavierVisuel/Lien.cs`). Elle fonctionne aussi sur le vieux .NET Framework 4 de la Pédale et du Clavier.
- **Chiffré** : texte des messages, audio, prénom, texte de l'appel.
- **Reste visible pour le serveur** (nécessaire pour livrer) : le canal, l'heure, le type (appel ou message), les accusés de réception.
- Les notifications Firebase ne transportent plus que du chiffré ; l'appli Aidant déchiffre sur le téléphone.
- Le « dernier message non lu » est calculé par l'appli Aidant elle-même, plus par le serveur.

## Déploiement en 3 temps, sans rien casser

Il y a 13 personnes reliées aujourd'hui. Une appli pas encore mise à jour doit continuer à marcher pendant la transition.

1. **Savoir lire** : le serveur accepte l'empreinte et transporte le chiffré sans y toucher ; toutes les applis apprennent à lire les messages chiffrés. Elles écrivent encore en clair et envoient encore la clé. Rien ne change pour les utilisateurs.
   - Fait le 10/12/2026 pour le serveur et Ma Voix (`server/caregiver/access.js`, `src/features/caregivers/caregiverCrypto.ts`, tests `server/caregiver.e2e-transport.test.js` et `caregiverCrypto.test.ts` avec un exemple fixe à reprendre en Java et C#).
   - Fait le 10/12/2026 pour l'appli Aidant (`android/aidant/.../CaregiverCrypto.java`, déchiffrement dans `MessageItem.fromJson`, tests `CaregiverCryptoTest.java`). L'alarme de l'Aidant ne lit pas le contenu des appels (elle sonne avec le nom choisi par l'aidant) : le chiffrement ne peut donc pas l'empêcher de sonner.
   - Les applis n'envoient l'empreinte à la place de la clé qu'à l'étape 2, une fois le nouveau serveur en ligne : un ancien serveur ne comprendrait pas l'empreinte et l'appel partirait dans le mauvais canal.
2. **Écrire chiffré** : quand tout le monde a la mise à jour (un message prévient les 13 utilisateurs), les applis envoient l'empreinte au lieu de la clé, et envoient chiffré.
   - Codé le 10/12/2026, **coupé par défaut**. Toutes les applis envoient la preuve au lieu de la clé dès maintenant (le serveur en ligne la comprend). Elles chiffrent le prénom et le texte seulement quand le serveur répond `sealedWrites: true` : réglage `CAREGIVER_SEALED_WRITES=1` dans les variables d'environnement du service Render. Les applis retiennent la réponse (`GET /api/caregiver-crypto` au démarrage et dans chaque réponse d'appel ou de message) : on bascule sans republier. Si le chiffrement échoue, l'envoi part en clair plutôt que d'être perdu.
   - Fichiers : `server/caregiver/access.js` et `routes.js` ; Ma Voix `caregiverCrypto.ts`, `useCaregiverAlerts.ts`, `CaregiverMessagesPage.tsx`, `useCaregiverMessageStreams.ts`, `InterventionFinish.tsx` ; Aidant `CaregiverCrypto.java`, `AidantActivity.java`, `AidantMessageUtils.java`, `AlarmListenerService.java` ; Pédale et Clavier `s24-controle/PedaleGERUI/MaVoixAlarm.cs` (hors dépôt git, copie de sauvegarde dans `PedaleGERUI/backups/avant-chiffrement-aidant-*`).
   - Les trois langages produisent le même message chiffré octet pour octet avec l'exemple fixe (tests `caregiverCrypto.test.ts`, `CaregiverCryptoTest.java`, `AlarmTests.cs`).
   - **Avant de basculer le réglage :** publier les nouvelles versions de Ma Voix, de l'appli Aidant, de la Pédale et du Clavier, attendre que les 13 personnes reliées les aient installées, retirer la page web d'alerte. Tant que le réglage est coupé, rien ne change pour personne.
3. **Verrouiller** : le serveur refuse le texte en clair et les clés entières. À partir de là, le serveur ne voit plus rien.

## Ce qu'il faut modifier

| Partie | Fichiers principaux | Taille |
|---|---|---|
| Serveur | `server/caregiver/access.js`, `alerts.js`, `messages.js`, `server/caregiver-push.js`, `server/caregiver-store.js` | moyenne |
| Ma Voix (web, iPhone, Android) | nouveau `src/features/caregivers/caregiverCrypto.ts`, `CaregiverMessagesPage.tsx`, `useCaregiverAlerts.ts`, `useCaregiverMessageStreams.ts` | moyenne |
| Ma Voix Aidant (Android, Java) | nouveau `CaregiverCrypto.java`, `AidantActivity.java`, `AlarmListenerService.java`, `FullScreenAlarmActivity.java`, réception des notifications | grosse |
| Ma Voix Pédale (C#) | `s24-controle/PedaleGERUI/MaVoixAlarm.cs` | petite |
| Ma Voix Clavier (C#) | `ClavierVisuel/AlarmeBouton.cs` | petite |
| Ma Voix Mobile | rien : elle ne passe pas par ce serveur | aucune |

**Trouvé en route, à traiter avant l'étape 3 :**
- **Liaison des pédales** (`src/features/caregivers/pedalPairing.ts`, table `pedal_pairing_profiles`) : Ma Voix envoie à Supabase la liste des aidants de la pédale **avec leurs clés secrètes en clair**. Tant que c'est le cas, le chiffrement ne protège pas ces liens. Il faut chiffrer cette liste (comme la liaison des appareils) ou passer les pédales sur le code unique, qui est déjà chiffré.
- **Notifications iPhone** (`server/caregiver-apns.js`, arrivé dans `main` le 10/12/2026) : Apple affiche le texte de la notification tel quel. Quand le nom ou le message est chiffré, le serveur met le texte par défaut (« Appel Ma Voix », « J'ai besoin de mon aidant. »), jamais le charabia `mvc1:`. Une appli Aidant iPhone devra elle aussi savoir déchiffrer avant l'étape 2.
- **Page web d'alerte** (`/aidant-alerte`, servie par `server/index.js`) : les aidants sans l'appli reçoivent les appels dans le navigateur. **Décision du 10/12/2026 : on ne la fait pas évoluer.** Une page web ne sonne pas quand le téléphone ou le PC est en veille : pas assez sûre, pas pro. L'appli Ma Voix Aidant reste le seul récepteur d'alarme. À l'étape 2, une fois les appels chiffrés, cette page n'affichera plus que du charabia : la retirer à ce moment-là et dire aux aidants qui s'en servent d'installer l'appli.

**Tests croisés** : un même message chiffré par Ma Voix (TypeScript) doit être lu par l'Aidant (Java), et un appel chiffré par la Pédale (C#) doit sonner sur l'Aidant. Des exemples fixes communs aux trois langages vérifient que tout le monde chiffre pareil.

## Le passage en Europe

**Étape E1, juste après le chiffrement**
- Nouvelle base Supabase en Europe : Francfort ou Paris. Les données à recopier sont petites (appels des 30 derniers jours, liaisons d'appareils).
- Nouveau serveur Render à Francfort.
- Une **adresse à ton nom**, par exemple `api.mavoix-app.fr`, pour ne plus dépendre de l'adresse Render. La Pédale a l'adresse `mavoix.onrender.com` écrite en dur, et chaque appli Aidant garde l'adresse du serveur dans ses liens : l'ancien serveur reste donc un simple relais vers le nouveau jusqu'à ce que tout le monde soit à jour. Comme tout est chiffré à ce moment-là, ce relais ne voit rien.
- Mettre à jour la page de confidentialité du site.

**Étape E2, seulement pour Ma Voix Pro et si c'est nécessaire**
- Si l'Agence du numérique en santé confirme qu'il faut un hébergeur certifié « données de santé » (HDS) même quand tout est chiffré, passer chez un hébergeur certifié : OVHcloud, Scaleway, ou un service français comme Clever Cloud ou Scalingo. Chacun est à vérifier sur la liste officielle de l'ANS : https://esante.gouv.fr/offres-services/hds/liste-des-hebergeurs-certifies
- Render et Supabase ne figurent pas, à ma connaissance, parmi les hébergeurs certifiés HDS.
- Question à poser à l'ANS avant de payer : « Un service qui ne transporte que des données chiffrées de bout en bout, sans jamais avoir les clés, doit-il être hébergé chez un hébergeur certifié HDS ? »

## Ce que tu fais, toi

- Tu valides chaque étape avant qu'elle parte en ligne.
- Tu essaies les versions de test sur ton S24 et ton PC, avec ta souris de tête et ta pédale.
- Tu envoies aux 13 utilisateurs le message de mise à jour (je l'écris).

## Ordre conseillé

1. Chiffrement côté Ma Voix et serveur (étape « savoir lire »).
2. Appli Aidant, puis Pédale et Clavier.
3. Tests croisés et essais réels.
4. Étape « écrire chiffré », puis « verrouiller ».
5. Passage en Europe (E1).
6. Question à l'ANS, puis E2 seulement si Ma Voix Pro démarre.
