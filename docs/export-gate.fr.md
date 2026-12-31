# La porte d'export (C9)

🇬🇧 [Read this page in English](export-gate.md)

Trois choses construites dans ce dépôt partent ailleurs :

| Sortie | Artefact | Destination |
|---|---|---|
| `mcpb` | `obsidian-mcp-router-v<version>.mcpb` | MCPHub |
| `okf` | un bundle de connaissances OKF v0.1 | la personne avec qui vous le partagez |
| `release` | un tag git + des notes de version publiées | GitHub, et tous les flux qui le recopient |

Chacune est une occasion de fuite, et jusqu'à v0.68.0 rien ne reliait un artefact
publié au commit qu'il prétendait être. Les trois passent désormais par un seul
module : [`src/helpers/export-gate.mjs`](../src/helpers/export-gate.mjs).

```bash
npm run gate                                  # analyser la surface mcpb
node scripts/export-gate.mjs scan release     # analyser la surface release
node scripts/export-gate.mjs audit x.mcpb     # vérifier un artefact, sans extraction
npm run build:mcpb                            # construire à travers la porte
```

---

## Pourquoi une liste blanche, en un exemple concret

`scripts/build-mcpb.ps1` sélectionnait auparavant les fichiers avec la liste
d'exclusion `/XD` + `/XF` de robocopy. Une liste d'exclusion n'est complète que
jusqu'à la dernière fois où quelqu'un a pensé à la mettre à jour, et elle ne
l'était pas :

```
server/.codex/config.toml        ← un jeton Authorization bearer actif
server/.superpowers/…            ← 25 documents de revue internes
server/.githooks/…, .gitignore   ← réservés au développement
```

Tout cela se trouvait dans `obsidian-mcp-router-v0.67.1.mcpb`, le fichier envoyé
à MCPHub. `.codex/` est *ignoré par git précisément parce qu'il contient un
identifiant secret* — git savait le protéger, pas le bundle, parce que le dossier
a été créé après la rédaction de la liste d'exclusion.

La même liste d'exclusion échouait aussi dans l'autre sens. `/XD .claude`
correspondait à un dossier de ce nom **à n'importe quelle profondeur**, et
écartait donc sans rien dire
`templates/reference-vault-skeleton/.claude/settings.json` — un fichier suivi par
git qui fait partie du squelette de vault que le bundle existe justement pour
livrer.

Avec `contracts/export-allowlist.json`, un fichier est livré parce qu'un motif le
nomme. L'effet mesuré du changement :

| | avant | après |
|---|---|---|
| entrées | 9695 | 9584 |
| vrais fichiers retirés | — | 33 (dont le jeton) |
| vrais fichiers rajoutés | — | 1 (les réglages du squelette) |
| entrées de dossiers seuls retirées | — | 63 |
| fichiers perdus sans le dire | — | **0** |

La syntaxe de la liste blanche accepte `**`, `*` et un raccourci avec barre
oblique finale. Elle n'a **pas de négation**, volontairement : une liste blanche
avec des négations est une liste d'exclusion déguisée. Quand quelque chose de
généré ne doit pas être livré, on le déclare dans `vendoredPrune` avec une raison
écrite, on ne le cache pas sous forme d'exclusion.

---

## Ce que l'analyse recherche

Cinq catégories, chacune avec un cas de test dédié *et son jumeau propre* dans
`tests/export-gate.test.mjs` — le jumeau est ce qui prouve qu'une règle fait la
différence au lieu de tout faire correspondre.

| Catégorie | Ce qu'elle attrape |
|---|---|
| `secret` | blocs de clé privée, formats de clés AWS/GitHub/Slack/Anthropic/OpenAI/Google/npm, JWT, en-têtes `Authorization:`, et affectations génériques `key = <high-entropy blob>` |
| `personal-email` | toute adresse hors des domaines réservés (`example.com`, `.test`, `.invalid`, GitHub noreply) et de la liste `emailAllowlist` du contrat |
| `private-path` | profils utilisateur Windows, `/home/…`, `/Users/…`, partages UNC, plus les vraies racines de la machine |
| `symlink` | tout lien symbolique dans l'ensemble à livrer |
| `path-traversal` | segments `..`, chemins absolus, lettres de lecteur, octets NUL, noms de périphériques réservés de Windows |

### Deux zones, et une limite dite au lieu d'être sous-entendue

Les fichiers `authored` (écrits ici) passent les cinq catégories. Les fichiers
`vendored` (`node_modules/`, produits par `npm ci` à partir du lockfile commité)
passent les règles de sûreté des chemins et les règles de secrets **à forme
reconnaissable**, mais pas la règle générique `key = <blob>`.

Cette règle demande si un auteur *voulait* qu'une valeur soit un identifiant
secret. Ce jugement peut s'exercer sur environ 310 fichiers écrits ici, pas sur
environ 9 300 fichiers tiers, où les exemples de documentation la déclenchent sans
cesse — hono et undici en livrent chacun un, et `css-select` affecte un sélecteur
CSS à une clé littéralement nommée `password`. L'appliquer là produirait une liste
permanente de résultats mis en sourdine, et c'est ainsi qu'on cesse de lire un
analyseur. Les adresses e-mail et les dossiers personnels d'une dépendance sont de
même des faits venus d'en amont, pas une fuite de notre part.

Donc : **un identifiant secret dans une dépendance n'est attrapé que s'il a un
format reconnaissable.** C'est une vraie limite, et elle figure ici plutôt que
dans une note de bas de page.

### Rien n'est sauté en silence

Un octet NUL suffisait autrefois à exempter un fichier de *toutes* les règles de
contenu. Ce n'est pas un trou théorique : un fichier UTF-16 — ce que produisent
« Enregistrer en Unicode » et le `>` de PowerShell 5.1, et qui est de l'ASCII
parfaitement lisible pour quiconque l'ouvre — est rempli de NUL, et un tel fichier
sous `src/` ou `templates/` était livré sans la moindre analyse pendant que la
porte annonçait « no leak found » (aucune fuite trouvée).

Le premier correctif s'appuyait sur la *parité* des NUL, ce qui supposait
discrètement que le texte était de l'ASCII — si bien qu'une note UTF-16 en
japonais ou en russe, sans NUL dans aucune des deux positions, était encore
analysée comme une chaîne vide. La détection se fait désormais sur la qualité du
décodage : les deux boutismes sont essayés, et quand l'un des deux se lit comme du
texte (majoritairement imprimable, avec une part plausible d'ASCII), il est
analysé ; quand les deux le font, **les deux sont analysés**, parce qu'un
analyseur de fuites ne devrait jamais avoir à deviner. Un repli pour les fichiers
bourrés de NUL attrape l'UTF-32 et tout ce qui a cette forme. Pour un contenu
réellement binaire, les suites de caractères ASCII imprimables sont extraites et
analysées. Un PNG ne produit toujours rien ; un jeton bearer placé à l'intérieur
ne passe pas entre les mailles à cause des octets qui l'entourent.

Et le décompte est **affiché**, pas seulement calculé :

```
  read as: text 309
```

Deux tentatives précédentes pour ce compteur ont chacune fini sans aucun
consommateur — la valeur existait et personne ne pouvait la voir. « No leak
found » sur une arborescence largement illisible n'affirme pas la même chose que
les mêmes mots sur une arborescence lue en entier, et l'opérateur peut maintenant
faire la différence.

### Les octets qui n'appartiennent à aucune entrée

Une archive a des emplacements pour des données qu'aucun fichier n'occupe : le
commentaire de l'EOCD, et le champ extra local de chaque entrée. Rien ne les
lisait, si bien qu'un jeton bearer rangé dans l'un ou l'autre passait l'audit sans
la moindre remarque. Les deux sont désormais analysés, comme le sont `SHA256SUMS`
et `export-manifest.json` eux-mêmes — ces deux-là sont exemptés de la comparaison
des *sommes de contrôle*, jamais de l'analyse des *fuites*.

### Les exceptions exigent une raison écrite, un chemin et une catégorie

Il n'y a pas de `--skip-scan`. Un résultat indésirable se fait taire par une
entrée dans `scanExceptions`, et chacun de ces éléments est obligatoire :

- une `reason` d'au moins 20 caractères ;
- un motif `path` qui n'est pas `**` ;
- une `category`, qui ne peut pas être `path-traversal` ni `symlink`.

Une entrée à laquelle il manque l'un d'eux est elle-même signalée comme un
résultat **et ne supprime rien**. Cette sévérité n'est pas théorique : tant que
les trois champs étaient facultatifs, une seule entrée contenant seulement
`{ "reason": "..." }` faisait taire toutes les catégories sur tous les fichiers —
l'analyseur entier éteint par une seule ligne pleine de bonnes intentions. Les
résultats de traversée de chemin et de liens symboliques ne peuvent pas être mis en sourdine, parce
que ce ne sont pas des jugements sur une intention ; ce sont des propriétés de
structure qui cassent l'extraction chez le consommateur, et aucune raison écrite
ne les rend sûrs.

Les exceptions sont délimitées par paquet, jamais par un nom de fichier de build
haché qui change à la prochaine mise à niveau.

### Le piège de l'autoréférence

Un fichier qui écrit en toutes lettres les motifs que l'analyseur traque fait que
l'analyseur se déclenche sur lui-même. Le code source, le contrat et les tests de
la porte *décrivent* donc les formats d'identifiants et les assemblent à
l'exécution au lieu de les écrire littéralement. Mettre plutôt ces fichiers en
exception aurait rendu l'analyseur aveugle à un vrai secret commité dans le code
source de la porte elle-même.

Cela touche aussi la documentation, et il est facile de tomber dedans : l'entrée
du CHANGELOG annonçant cette fonction illustrait à l'origine la règle des
emplacements génériques avec un nom de compte d'apparence réaliste comme
*contre*-exemple, et la porte a refusé la surface release à cause de cela.
Décrivez la règle ; ne la démontrez pas avec une chaîne qui la satisfait.

---

## Reproductibilité : ce qui est garanti, et ce qui ne l'est pas

### Mesuré

Deux builds propres complets du même commit — chacun avec son propre `npm ci`, le
staging effacé entre les deux — produisent une archive **identique octet pour
octet** :

```
build 1: 744c56b3a24ff7936c84ceab56cfba7bbe3b91f7aab329c9fbea541116bea66f
build 2: 744c56b3a24ff7936c84ceab56cfba7bbe3b91f7aab329c9fbea541116bea66f
```

La CI relance cela à chaque push (job Windows), et fait échouer le build si
les deux empreintes diffèrent.

### Normalisé par le module d'écriture

| | |
|---|---|
| ordre des entrées | trié selon l'ordre des octets UTF-8, pas l'ordre du système de fichiers |
| mtime | figé à l'époque DOS, 1980-01-01T00:00:00 |
| séparateurs | toujours `/` ; pas de `/` initial, pas de lettre de lecteur |
| version créatrice | hôte 0 (MS-DOS) — jamais le vrai système d'exploitation |
| attributs externes | 0 — aucun mode unix, aucun bit FAT, aucune fuite d'umask |
| champs extra | vides — aucun bloc d'horodatage `UT`/`Unix`/`NTFS` |
| entrées de dossiers | non écrites ; les consommateurs créent les dossiers parents |
| compression | deflate niveau 9, ou STORE quand deflate ne réduit pas la taille |
| manifeste | ne porte **aucun horodatage** — un commit, pas une horloge |

### NON garanti — disons-le clairement

1. **D'une version de Node/zlib à l'autre.** Une entrée identique à un niveau
   identique donne des octets identiques pour un build donné de zlib, mais zlib
   peut changer son encodeur d'une version à l'autre. Un build sur Node 20 et un
   sur Node 22 peuvent produire des archives différentes — toutes deux valides.
   Le manifeste enregistre `node` et `zlibVersion` afin que, lorsque deux builds
   d'un même commit divergent, il dise si l'environnement d'exécution en est la
   cause.

   Notez la conséquence, car elle passe facilement inaperçue : ces deux chaînes
   sont elles-mêmes *à l'intérieur* de l'archive. La clé de reproductibilité est
   donc **commit + chaîne d'outils**, pas le commit seul, et
   `--compression store` ne met **pas** d'accord deux versions différentes de
   Node — il retire seulement l'encodeur deflate de l'équation, pas
   l'environnement enregistré. La CI construit sur Node 22 ; un bundle construit
   en local sur un autre Node ne lui correspondra pas octet pour octet, par
   construction.
2. **D'une plateforme à l'autre.** Non testé, et il existe un obstacle connu :
   `npm ci` crée `node_modules/.bin` sous forme de vrais fichiers sous Windows et
   de liens symboliques sous Linux. Ce dossier est élagué avant que la porte ne
   s'exécute (déclaré dans `vendoredPrune`), ce qui supprime l'obstacle — mais
   *l'égalité octet pour octet entre plateformes n'a pas été mesurée et n'est pas
   revendiquée.* Le bundle est construit sous Windows.
3. **Les octets d'entrée eux-mêmes.** La porte reproduit une archive à partir d'un
   ensemble de fichiers ; elle ne peut pas rendre cet ensemble de fichiers
   reproductible. Un clone avec `core.autocrlf=true` n'a pas les mêmes octets sur
   disque qu'un clone avec `input` (le réglage de ce dépôt), et la sortie de
   `npm ci` dépend de la version de npm. Les deux se situent en amont de ce
   module.

4. **Un arbre de travail modifié.** `source.dirty` est enregistré dans l'archive ;
   un build à partir de sources modifiées est donc *marqué* mais pas refusé — et
   deux builds issus de deux états modifiés différents diffèrent.
   `--untracked-files=no` empêche les fichiers de brouillon qui traînent de le
   faire basculer. Ce bit a lui-même été un bug qui mérite d'être noté : le build
   écrit deux fichiers annexes à côté du bundle, ils n'étaient ni suivis ni
   ignorés, et le premier build salissait donc l'arborescence que le second
   hachait — ce qui faisait échouer, sur chaque runner propre, l'étape de CI qui
   existe pour prouver la reproductibilité, en accusant le module d'écriture ZIP.
   `git status` est maintenant lu une seule fois, avant que quoi que ce soit ne
   soit écrit, et les fichiers annexes sont ignorés par git.

### ZIP64 n'est pas implémenté

Le module d'écriture lève une erreur quand une archive dépasserait 65535 entrées ou 4 GiB,
au lieu d'émettre sans rien dire un répertoire central tronqué. Le lecteur
reconnaît une archive ZIP64 et le signale au lieu de mal l'interpréter.

---

## Auditer sans extraire

La moitié dangereuse de la consommation d'une archive, c'est de la décompresser —
zip-slip, évasions par lien symbolique, noms de périphériques, collisions de
casse. Chaque vérification trouve donc sa réponse dans les octets :

```bash
node scripts/export-gate.mjs audit obsidian-mcp-router-v0.68.0.mcpb
```

- **noms** — traversée de chemin, liens symboliques, noms de périphériques
  Windows, collisions de casse qui font disparaître un fichier sans bruit à
  l'extraction, mtimes non normalisés
- **structure** — l'en-tête de fichier local de chaque entrée face à son
  enregistrement dans le répertoire central, les compteurs de l'EOCD face aux
  enregistrements réellement présents, les noms en double, les déclarations
  multi-disques
- **intégrité** — le CRC-32 enregistré de chaque entrée face à son contenu réel
- **contenu** — à nouveau l'analyse complète des fuites, sur ce qui se trouve
  vraiment dans l'archive
- **la chaîne** — le sha256 de chaque entrée face au fichier `SHA256SUMS`
  transporté dans l'archive, et `SHA256SUMS` face à l'empreinte épinglée dans
  `export-manifest.json`

Il a fallu fermer trois façons distinctes de cacher une entrée, une par tour de
revue, et elles méritent d'être listées parce que chacune semblait fermée après le
correctif précédent :

1. **Abaisser le nombre d'entrées de l'EOCD.** L'enregistrement reste dans le
   fichier et tombe hors de la boucle du lecteur. Fermé en exigeant que l'analyse
   s'arrête exactement à la fin déclarée du répertoire.
2. **Ajouter à la fin un nouvel EOCD** avec un compte plus bas *et* un
   `centralSize` plus court. Tous les invariants de (1) tiennent encore. Fermé en
   exigeant que le répertoire se termine exactement là où commence l'EOCD.
3. **Ajouter un enregistrement local que le répertoire ne déclare jamais.** Toutes
   les vérifications ci-dessus parcourent le *répertoire central* ; un
   enregistrement local complet glissé avant lui — avec le décalage de l'EOCD
   augmenté de quatre octets — leur était donc invisible à toutes, alors qu'un
   lecteur en flux extrayait le fichier. Fermé en exigeant que les entrées
   déclarées **pavent** le fichier de façon contiguë : aucun trou, aucun
   chevauchement, et une fin exactement au répertoire central.

Les vérifications de structure existent parce qu'un ZIP enregistre ses métadonnées
**deux fois** et que les consommateurs ne sont pas d'accord sur la copie à
croire. Les outils de listage (`unzip -l`, `7z`, .NET, le `zipfile` de Python)
lisent le répertoire central ; les lecteurs en flux (le `ZipInputStream` de Java,
le `unzipper` de node, libarchive depuis un tube) lisent les en-têtes locaux et ne
voient jamais le central. Une archive dont l'enregistrement central dit
`server/abc.mjs` alors que son en-tête local dit `../../evil.mjs` se liste donc
comme innocente et s'échappe de la racine d'extraction — une retouche de 14 octets
suffisait, et toutes les autres vérifications passaient. De même, décrémenter le
nombre d'entrées de l'EOCD laisse un enregistrement entièrement formé,
physiquement présent et simplement invisible pour un lecteur qui fait confiance au
compte.

### La cohérence n'est pas l'authenticité — la version honnête

La chaîne prouve que l'archive **est d'accord avec elle-même**. Elle ne prouve pas
que l'archive est celle que l'éditeur a construite. Un attaquant qui réécrit
ensemble un fichier, `SHA256SUMS` *et* le manifeste produit une archive
parfaitement cohérente — la suite de tests contient cette contrefaçon complète et
affirme qu'elle passe l'audit sans remarque, précisément pour que personne ne
relise la chaîne comme une signature.

Ce qui la réfute, c'est une empreinte obtenue **ailleurs** : le fichier annexe
`.sha256` publié à côté de la version, comparé au moyen de
`expectArchiveSha256`. Le résultat rapporte donc deux booléens distincts —
`integrityVerified` (les contenus ont été décompressés et hachés) et
`authenticityVerified` (une empreinte externe a été fournie et correspond) — au
lieu d'un seul `ok` qu'on pourrait lire comme plus qu'il n'est. Un audit
superficiel enregistre `integrity-not-verified` comme un problème à part entière.

Une archive sans `SHA256SUMS` est signalée comme n'ayant jamais passé la porte, ce
qui est la vérité pour tout bundle construit avant v0.68.0.

---

## Ce que chaque sortie fait de la porte

**`mcpb`** — `scripts/build-mcpb.mjs` met en staging la liste blanche, lance
`npm ci`, élague les dossiers générés qui sont déclarés, fait passer
l'arborescence en staging par la porte, et refuse d'écrire quoi que ce soit en cas
de résultat. Il audite ensuite l'archive qu'il vient de produire.
`build-mcpb.ps1` ne fait que transmettre ; le build à liste d'exclusion a été
supprimé au lieu d'être gardé comme repli, parce qu'un chemin qui fonctionne pour
contourner une porte est un moyen de la contourner.

**`okf`** — `buildOkfBundle` lance l'analyse à chaque export. L'analyse n'est pas
facultative ; ce qui est conditionnel, c'est la récompense : `SHA256SUMS` et
`export-manifest.json` ne sont ajoutés **que si le bundle est propre**, si bien
qu'un bundle qui fuit ne peut pas être livré en arborant un jeu de sommes de
contrôle d'apparence valide. Le verdict se trouve dans `report.gate.ok`, et c'est
l'appelant qui décide — lui seul sait si une adresse dans une note de vault est
une fuite ou le sujet même de la page.

**`release`** — `scripts/create-release.mjs` analyse, pour **chaque tag en
attente**, les blobs de ce tag tels que les lisent `git ls-tree` + `git cat-file`,
plus les notes de version comme un document à part — le tout avant le premier
push.

Trois choix délibérés, que la première version avait chacun ratés :

- **Le tag, pas l'arbre de travail.** Un secret commité puis « corrigé » sur le
  disque sans commit passait une analyse de l'arbre de travail alors que le tag
  publiait la clé.
- **Tous les blobs suivis, pas le sous-ensemble de la liste blanche.** GitHub
  génère une archive des sources qui contient *tous les fichiers suivis* ; la
  liste blanche `release` régit ce que nous assemblons, et ne peut pas réduire une
  archive fabriquée par GitHub. `docs/`, `tests/`, `.github/` et les fichiers de
  déploiement sont publiés de toute façon ; les 465 blobs suivis sont donc tous
  analysés — pas les 309 que la liste blanche sélectionne. Les blobs de liens
  symboliques (mode `120000`) sont lus comme des liens, pas comme des fichiers
  texte d'une ligne.
- **Chaque tag en attente, pas seulement le tag courant.** Ce script publie un
  *arriéré* ; un tag plus ancien porteur d'une fuite serait sinon publié sur la
  foi de l'arborescence propre du jour.

Les notes sont une prose écrite à la main à la fin d'une longue session, c'est
exactement le moment où un vrai chemin s'y retrouve collé. Un tag est public dès
l'instant où il est poussé ; un refus au préalable ne coûte rien.

---

## Les racines privées sont déduites, jamais commitées

Les règles qui attrapent un chemin privé *structurel* (`C:\Users\…`, `/home/…`)
ne demandent aucune configuration. Celles qui attrapent les chemins de **cette
machine** en demandent une — et écrire `C:\VAULTS\…` dans un fichier suivi afin de
détecter sa publication reviendrait à le publier.

Elles sont donc assemblées au moment de l'appel à partir de la racine du dépôt, du
dossier personnel et de `OBSIDIAN_ROUTER_EXPORT_PRIVATE_ROOTS` (séparées par `;` ;
`:` sépare aussi les chemins POSIX, et les deux-points d'un lecteur Windows ne
sont pas pris pour un séparateur). Un test affirme que le contrat commité ne
contient aucune racine propre à une machine.

Les règles structurelles reconnaissent les emplacements génériques :
`C:\Users\me` et `${USER}` sont de la documentation, un vrai nom de compte n'en
est pas. (Écrit en prose volontairement — écrire ici un exemple de la seconde
espèce déclencherait la règle, comme c'est arrivé une fois.) Sans cette étape,
l'analyse rapportait 40 résultats de chemins privés sur ce dépôt, pour la plupart
ses propres exemples — et une vérification qui crie sur ses propres exemples est
une vérification que tout le monde apprend à ignorer. Sur les 20 qui restaient,
chacun a été corrigé à la source au lieu d'être mis en exception, de sorte que la
porte démarre avec **zéro exception dans la zone écrite ici**.
