# Associations des pédales aux auxiliaires

Les versions locales mises à jour de Ma Voix et du mode patient de Ma Voix Aidant
associent les liens à une commande de pédale. Aucune combinaison n'est affichée dans
les écrans de configuration des auxiliaires.

## Utilisation

1. Dans Ma Voix : Configurer → Sécurité → Téléphone aidant → Lier mon programmateur.
   Dans Ma Voix Aidant : mode Patient → Configurer le patient → Lier mon programmateur.
2. Saisir le code dans Mes auxiliaires → LIER LE PROFIL du programmateur Windows.
   Le code comporte 10 caractères, reste valable 10 minutes et ne sert qu'une fois.
3. Les noms et associations existantes sont récupérés. Choisir l'auxiliaire dans
   CONFIGURER, puis ENREGISTRER DANS LA PÉDALE.
4. Garder Ma Voix ou Ma Voix Aidant ouverte. Le programmateur peut être fermé.

Les changements se font dans l'application d'origine, ouverte et connectée à Internet.
Le programmateur actualise sa copie au démarrage et toutes les 30 secondes. Il conserve
la dernière copie reçue en cas de coupure et affiche l'échec d'actualisation.
Les auxiliaires désactivés ne sont pas proposés ; leur association reste réservée.
La liaison est indépendante de l'écriture USB et ne déclenche aucun appel.

Sur Windows, une liaison indique le profil attendu. Les appels utilisent les liens
actuels de ce profil, même si le programmateur est fermé ; les anciens liens en cache
ne peuvent pas réactiver un auxiliaire supprimé. Un autre profil ne reprend pas ses
associations. Les anciennes listes manuelles restent compatibles jusqu'à la liaison.

## Service de liaison

La fonction Supabase pedal-pairing est déployée sur le projet Mavoix.
Elle ne publie que l'identifiant et le nom du profil, les noms/canaux/clés des auxiliaires
et leurs associations. Aucun dossier médical ni message n'est transmis.
Les tables privées pedal_pairing_profiles et pedal_pairing_limits ont RLS activé,
aucun droit anon/authenticated, et un RPC SECURITY INVOKER accessible au seul service_role.
L'Edge Function vérifie des capacités aléatoires de 256 bits propres à la liaison ;
verify_jwt est désactivé pour permettre cette authentification indépendante des comptes.
Le propriétaire peut publier et révoquer ; le programmateur reçoit un accès en lecture.
Les codes ont 50 bits aléatoires, expirent en 10 minutes et sont consommés atomiquement.
Les requêtes sont limitées en base, y compris entre instances du service.

Le secret propriétaire est conservé localement dans Ma Voix (par profil et appareil)
ou dans les préférences privées Android. Il ne fait pas partie des exports de profil.
Le secret lecteur et les liens reçus sont chiffrés DPAPI dans le programmateur.
DÉLIER CE PC retire la copie locale ; Déconnecter les programmateurs supprime la
publication distante et invalide les lecteurs. La révocation est constatée au prochain
rafraîchissement. Changer d'appareil source nécessite une nouvelle liaison.

La migration locale 20260921214218 correspond à la migration appliquée au service.
Les tests SQL de supabase/tests/pedal_pairing.sql s'exécutent dans une transaction
annulée ; ils vérifient les droits, l'expiration, l'usage unique, les associations,
la révocation et la limitation des tentatives. L'avis INFO « RLS enabled no policy »
est volontaire sur ces deux tables : seuls les appels du service peuvent y accéder.

## Comportement et portée

- Ma Voix Windows : réception dans la fenêtre ou en arrière-plan lorsque l'application
  reste ouverte, avec signalement si une autre application utilise déjà la commande.
- Ma Voix dans un navigateur / sa version Android : la page doit recevoir les touches
  du clavier externe, généralement en restant au premier plan.
- Ma Voix Aidant Android : réception au premier plan, en mode patient, depuis ses
  différentes pages. Le destinataire est celui de la pédale, indépendamment du
  destinataire affiché dans la liste. Le mode aidant ne déclenche pas ces appels.
- Aucun service d'accessibilité, service résident supplémentaire ou démarrage Windows
  n'est ajouté. Le PC/téléphone éteint n'est pas pris en charge.
- Aucun test physique n'a été effectué sur Android, macOS ou iOS pendant cette intégration.
  Les touches F13 à F24 ont des codes Android standard à partir de l'API 36 ; F1 à F11
  utilisent les codes disponibles depuis l'API 11. Aucun code matériel incertain n'est deviné.

Ma Voix conserve le fonctionnement existant des interventions : le premier appui appelle
la personne et un nouvel appui volontaire peut terminer l'intervention de cette même
personne. Les répétitions de touche et rebonds sont filtrés. Ma Voix Aidant utilise son
envoi d'appel existant, avec protection contre les envois simultanés.

## Données et contrat d'intégration

- Commande : Ctrl + Alt + Maj + F1, F2, etc. F12 est exclue car réservée sous Windows.
- Le champ `pedalKey` est conservé dans les liens enregistrés et dans les URL partagées.
- Les numéros supprimés restent réservés : aucun décalage ni réattribution silencieuse.
  Les 23 emplacements incluent les numéros retirés ; une valeur 0 indique l'absence
  d'emplacement et ne peut pas être programmée comme une association valide.
- Windows : lecture du fichier `%LOCALAPPDATA%\PedaleGERUI\programmation-boutons\auxiliaires.protected`
  avec DPAPI du compte courant, transmission en mémoire uniquement au renderer de confiance.
  Aucune clé d'accès n'est écrite en clair sur disque ou dans les journaux de diagnostic.
- Android : champs persistés dans les préférences privées existantes ; conservation
  après renommage, suppression, régénération du lien et redémarrage.
- Le relais de liaison transporte `pedalKey`, qui est interprété localement
  par les applications et le programmateur. L'API d'appel reçoit le canal et la clé du
  destinataire exact, selon le contrat existant.

## Vérification

- Tests TypeScript : attribution, persistance, suppression, ambiguïtés, raccourcis,
  répétitions, ancien F13, IPC et enregistrement des commandes globales simulé.
- Tests Java : touches Android, répétitions, migration des anciens liens,
  persistance, suppression, liens partagés et résolution du destinataire.
- `scripts/pedal-integration-smoke.cjs` ouvre une instance Electron masquée avec un
  profil isolé et intercepte tout HTTPS. Deux destinataires sont testés dans un ordre
  différent de leurs associations, ainsi que les associations absentes ou illisibles.
- `scripts/check-pedal-reader.cjs` vérifie la lecture Windows en affichant uniquement
  le nombre d'associations et leurs numéros, sans identité ni lien secret.

Les essais ne contactent aucun auxiliaire réel. Les builds sont locaux ; ils ne
publient pas automatiquement une mise à jour du site ni des fichiers en téléchargement.

Références : [raccourcis globaux Electron](https://www.electronjs.org/docs/latest/api/global-shortcut),
[codes clavier Android](https://developer.android.com/reference/android/view/KeyEvent).

## Vérification de la liaison

- 126 tests Vitest, 452 vérifications C# et 10 tests Android.
- Test C# contre le service réel avec un profil fictif, retiré à la fin : liaison,
  code à usage unique, stockage chiffré, renommage, rotation de clé, suppression, révocation.
- scripts/pairing-ui-smoke.cjs : parcours réel React avec réseau intercepté,
  code, modification automatique, redémarrage, mobile et déconnexion.
- Aucune alerte réelle ni écriture USB pendant ces vérifications.

## Publication Netlify du 22 septembre 2026

- Site de production : https://mavoix.netlify.app.
- Déploiement : `6ab1ab4193cda04d82497f60` ; bouton « Lier mon programmateur » disponible.
- Téléchargements Ma Voix et Ma Voix Aidant remplacés par les APK de la version de liaison.
- 12 contrôles HTTP réussis : empreintes des fichiers publiés, anciennes URL des scripts,
  téléchargement des APK, version du cache et réponse 404 des scripts inexistants.
- 4 contrôles de l'interface publiée avec un profil fictif et des API simulées ; aucune alerte.
- Avant une prochaine publication, exécuter `npm run build`, puis
  `node scripts/prepare-netlify-deploy.cjs` pour mettre à jour les redirections des scripts.

## Récepteur Windows séparé

Le configurateur fournit maintenant `RecepteurPedales.exe`, installé pour le compte
courant sous `%LOCALAPPDATA%\MaVoix\RecepteurPedales`. Il réserve les raccourcis par
`RegisterHotKey` avec `MOD_NOREPEAT` et transmet directement les appels au service
existant. Le navigateur et le programmateur peuvent être fermés. Le profil utilisé
est celui lié dans Mes auxiliaires, vérifié à distance avant chaque appel.

La valeur `MaVoixRecepteurPedales` dans la clé Run du compte assure le démarrage à
l'ouverture de session. Mes auxiliaires permet d'activer ou de désactiver cette option.
La zone de notification permet aussi de quitter le récepteur pour la session.
Les interventions créées par le récepteur sont conservées avec DPAPI : un nouvel
appui termine son intervention et bloque les nouveaux appels pendant trois secondes.

Vérifié le 22 septembre 2026 : 33 contrôles dédiés, 453 contrôles du programmateur,
lecture réelle de la liaison et des interventions sans modification, puis un appui
physique sur la pédale gauche reçu en simulation depuis une autre fenêtre.
Le binaire installé a été relancé avec succès, sans fenêtre ni conflit de raccourci.
Aucune alerte réelle envoyée pendant les vérifications. Aucun réglage USB modifié.

