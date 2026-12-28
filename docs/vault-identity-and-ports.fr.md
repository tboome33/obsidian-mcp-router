# Identité d'un vault, propriété, et d'où viennent les ports

🇬🇧 [Read this page in English](vault-identity-and-ports.md)

> Livré en v0.94.0. Cette page est la référence pour les quatre choses qui ont changé ensemble : un vault
> a désormais une identité qui survit à un renommage, une installation en a une aussi, les ports des
> nouveaux vaults sont tirés dans une bande et vérifiés sur la machine, et seul le propriétaire d'un vault
> peut les réécrire.

---

## 1. Une installation tire sa base d'allocation une seule fois

La première fois que ce router provisionne un vault sur une machine, il enregistre deux choses dans
`~/.claude/obsidian-mcp-router/config.json` :

```json
{
  "installId": "…-un UUID-…",
  "installHostname": "ROBERT-PC",
  "portStart": 23742
}
```

`installId` est tiré d'une source cryptographique. `installHostname` est une **étiquette**, enregistrée au
moment où l'identité a été créée, et elle ne décide de rien — voir §5.

**Un `portStart` existant n'est jamais recalculé.** Si votre configuration en contient déjà un, il reste,
quoi que la bande ci-dessous ait pu choisir. L'installation du mainteneur a `portStart: 27181`, qui se
trouve dans la plage exclue, et il survit intact à chaque démarrage.

**Une valeur endommagée est signalée, pas remplacée.** Un `installId` qui n'est pas un UUID, ou un
`portStart` qui n'est pas un port, produit un diagnostic et reste en l'état. Écraser un identifiant cassé
rendrait silencieusement orphelins tous les vaults existants qui désignent cette installation comme leur
propriétaire — et cette mise à l'abandon ressemblerait exactement à un démarrage normal.

### Changer la base volontairement

```bash
node scripts/setup-vault.mjs --force-new-port-start --dry-run
```

Affiche le plan — ancienne base, nouvelle base, bande, nombre de vaults enregistrés, `installId: preserved`,
et **`EXISTING ports changed: 0`** — ainsi qu'un `approvedPlanSha256`. Ensuite :

```bash
node scripts/setup-vault.mjs --force-new-port-start --port-start <la base affichée> --approved-plan-sha256 <le sceau>
```

`--port-start` est obligatoire à l'application : la base écrite est la base que vous avez lue, jamais
tirée de nouveau. Le sceau refuse l'application si un vault a été enregistré, désenregistré ou renuméroté
entre-temps. Également disponible sous la forme `/obsidian-router:force-new-port-start`.

---

## 2. La bande, et ce qu'elle ne promet pas

Les nouvelles paires sont tirées dans **20000–32000 inclus, moins 27000–27999 inclus**. Les deux membres
d'une paire doivent tomber dans la partie autorisée ; une base proche d'un bord dont le partenaire
tomberait dehors est donc rejetée. Il n'y a pas de débordement : une bande épuisée donne une erreur
explicite, après un nombre fini d'essais, jamais un tirage discret en dehors.

Le plafond garde les deux ports sous 32768, là où Linux commence à distribuer des ports éphémères (Windows
commence à 49152). Le millier exclu est celui où vit la flotte historique — 54 ports configurés entre
27124 et 27192 — et où se trouvent les réglages d'usine de Local REST API (27124/27123).

**Une base aléatoire n'est pas une plage réservée.** Deux installations qui tirent chacune de leur côté
peuvent quand même entrer en collision ; le tirage rend seulement improbable que deux machines créant des
vaults dans le même ordre tombent sur les mêmes numéros. C'est pourquoi les deux autres vérifications
restent obligatoires :

- tous les ports déjà connus de cette installation sont exclus, pour **les deux** protocoles et à la fois
  depuis le registre et depuis le `data.json` de chaque vault ;
- chaque candidat est **testé par une liaison réseau (bind) sur la boucle locale** avant d'être promis,
  parce que le registre ne connaît que les vaults que le router a enregistrés. Un vault non enregistré, un
  serveur de développement ou un tunnel lui sont invisibles et parfaitement capables d'occuper le port —
  et Local REST API n'a aucun gestionnaire `EADDRINUSE` nulle part dans son `main.js`, si bien que le
  perdant de cette course ne se lie jamais et que son vault paraît *absent* plutôt que mal configuré.

**Un test n'est pas une réservation.** Rien ne retient le port entre la vérification et le moment où
Obsidian s'y lie. Une erreur ou un dépassement de délai du test compte comme *pris*, jamais comme libre.

---

## 3. Les paires historiques ne sont jamais normalisées

L'écart de `+10` est une convention appliquée à la **création** d'une paire. Ce n'est pas une loi à
laquelle la flotte obéit, et ce n'est jamais une règle de réparation : 18 des 27 paires en production ne
la respectent pas et six vont *à l'envers* (l'une d'elles est 27172/27145). Chaque port en clair est écrit
dans des liens `http://127.0.0.1:<port>/open/…` au fil des notes de l'utilisateur ; en déplacer un casse
des liens qui étaient corrects depuis des mois.

Un vault qui a déjà des ports les garde — quand il est adopté, quand il est revendiqué, quand la base
change, quand le registre est migré. La bande ne gouverne que la création.

---

## 4. L'identité d'un vault

`.obsidian/obsidian-mcp-router/identity.json` :

```json
{
  "schemaVersion": 1,
  "vaultId": "…-un UUID-…",
  "owner": { "installId": "…", "hostname": "ROBERT-PC" },
  "createdAt": "2026-09-09T…"
}
```

Il ne contient délibérément **aucune clé d'API** (il se trouve dans un dossier que Drive réplique),
**aucun chemin absolu** (il serait faux dès que le dossier serait déplacé, or c'est précisément
l'événement auquel ce fichier existe pour survivre), **aucun port** (ceux-ci vivent dans le `data.json` du
plugin, qui est ce que le plugin lie réellement — une copie ici serait une seconde source de vérité qui
dériverait sous la synchronisation), **aucun nom qui fasse autorité** (les noms sont locaux : vous pouvez
appeler un vault d'une façon et une autre machine d'une autre, sans que l'un des deux ait tort), et
**aucun identifiant matériel**.

### Pourquoi pas la clé d'API, ni les identifiants d'Obsidian

La clé d'API est un secret, elle est renouvelée périodiquement, et — surtout — un vault copié avec tout son dossier emporte la
clé de sa source : deux vaults indépendants peuvent donc présenter la même. Les identifiants de vault
d'Obsidian dans `%APPDATA%/obsidian/obsidian.json` sont attribués **par machine** : le même dossier ouvert
sur deux PC en a deux différents, ce qui est inutile comme identité entre des machines qui partagent des
vaults.

### Où vit le fichier, et les limites de ce choix

`.obsidian/` a été choisi (décision D2) parce qu'on peut le lire et l'écrire **pendant qu'Obsidian est
fermé**. Une note dans le contenu du vault devrait être écrite par MCP, MCP a besoin du serveur REST du
vault, et ce serveur ne tourne que lorsqu'Obsidian a le vault ouvert — migrer 27 vaults aurait donc voulu
dire ouvrir 27 vaults.

Les limites, honnêtement : Google Drive réplique `.obsidian/`, donc sur *cette* flotte l'identité voyage.
Elle ne voyagera **pas** forcément avec Obsidian Sync, ni avec un clone Git qui exclut `.obsidian/`.
Personne ne devrait décrire cet emplacement comme « toujours synchronisé ».

---

## 5. La propriété : ce qu'elle est, et ce qu'elle n'est pas

Seule l'installation enregistrée comme `owner` d'un vault peut réécrire le `data.json` de Local REST API
de ce vault. Cela couvre le provisionnement, le chemin de réparation `--upgrade-insecure-server`, et les
deux chemins de re-clonage des plugins.

**On compare les UUID. Jamais les noms de machine.** Deux machines peuvent porter la même étiquette et une
machine peut changer la sienne, donc :

| Situation | Verdict |
|---|---|
| L'`installId` du propriétaire est cette installation | autorisé |
| Un `installId` différent, le **même** nom de machine | refusé |
| Le même `installId`, un nom de machine **différent** | autorisé |
| `owner: null` — personne ne l'a revendiqué | refusé |
| Le fichier d'identité est absent, illisible ou endommagé | refusé, et jamais régénéré |

**« Propriétaire inconnu » est un état valide.** C'est l'état dans lequel les 27 vaults historiques
migrent tous, et il refuse les écritures — c'est tout l'intérêt : la friction est le signal qu'une
autorisation manque.

**La lecture n'est jamais soumise à condition.** Un vault étranger peut être lu, listé, et avoir son chemin
local enregistré. Seule l'écriture de sa propre configuration de plugin est refusée.

**C'est une règle que le router s'applique à lui-même, pas un verrou.** Drive peut écraser le fichier, une
personne peut le modifier, et un router plus ancien ignore son existence. L'identité est relue juste avant
toute mutation, ce qui réduit la fenêtre sans la fermer, et aucun verrou distribué n'existe entre deux
machines qui partagent un dossier.

### Revendiquer, transférer, libérer

```bash
node scripts/setup-vault.mjs --vault-owner "<chemin>" --show
node scripts/setup-vault.mjs --vault-owner "<chemin>" --claim
node scripts/setup-vault.mjs --vault-owner "<chemin>" --release --acknowledge-transfer
```

Prendre un vault qui a déjà un propriétaire exige `--acknowledge-transfer`, et le propriétaire actuel
comme le nouveau sont d'abord affichés. L'opération écrit un champ d'un fichier : **aucun port ne change,
aucune clé n'est créée, aucun vault n'est ouvert.**

Exécuter `setup-vault.mjs <path>` sur un vault **non revendiqué** le revendique — c'est un acte explicite,
vault par vault, contrairement à la migration, qui ne revendique rien.

---

## 6. Copie, réplique, déplacement — trois choses différentes

| Ce qui s'est passé | À quoi ça ressemble | Ce qui est fait |
|---|---|---|
| Le dossier a été **renommé ou déplacé** | un UUID, l'ancien chemin a disparu | l'enregistrement suit l'UUID : mêmes ports, même clé, mêmes liaisons, même nom personnalisé |
| Le dossier est une **réplique synchronisée** | un UUID, deux chemins, tous deux présents | **bloqué** — le modifier ici casse l'autre machine |
| Le dossier est une **copie indépendante** | un UUID, deux chemins, tous deux présents | **bloqué** tant que vous ne le dites pas explicitement |
| Deux écritures d'**un seul** répertoire | un UUID, deux chemins qui se normalisent en un seul | fusionnées en silence ; c'est un seul vault |

Un UUID en double ne déclenche **jamais** de régénération automatique. Les trois situations ci-dessus sont
indiscernables de l'extérieur et appellent des actions opposées ; deviner « copie » puis régénérer
identité, clé et ports détruit une réplique.

Détacher une copie exige un consentement explicite : qu'elle doit devenir indépendante *et* que ses
modifications ne se propageront pas en retour par la synchronisation. Si la copie sert déjà un port HTTP
en clair, des liens pointent peut-être déjà dessus — le détachement est alors bloqué plutôt que de créer un
jumeau ou de casser des liens.

**Retrouver un vault déplacé a ses limites.** Le router ne fouille pas vos disques. Donnez-lui le nouveau
chemin.

### Clés d'API partagées

Depuis la v0.94.0, le router compare les empreintes de clés entre **tous** les vaults enregistrés, pas
seulement contre la référence. Une correspondance est **signalée et jamais réparée** : une réplique
synchronisée partage légitimement la clé de sa source, la renouveler enfermerait l'autre machine
dehors, et donner aux deux vaults des UUID distincts ferait paraître le registre correct tandis que la
sonde d'identité resterait ambiguë. Seul un SHA-256 tronqué est affiché — jamais la clé, jamais un préfixe
de la clé.

---

## 7. Migrer le registre

```bash
node scripts/setup-vault.mjs --migrate-vault-identities --dry-run
node scripts/setup-vault.mjs --migrate-vault-identities --approved-plan-sha256 <sceau>
```

Une opération **explicite**, jamais un effet de bord du démarrage. Elle marque chaque vault enregistré
d'un UUID (`owner: null`) et réécrit la configuration du router pour indexer les vaults par cet UUID
(`schemaVersion: 2`, `vaultsById`). `portRegistry` est supprimé : le garder laisserait une seconde copie,
modifiable indépendamment, des mêmes faits. L'index par chemin que tous les appelants utilisent est dérivé
de `vaultsById` à chaque lecture.

Elle ne change **aucun port, aucune clé, aucun `data.json`**. Les noms personnalisés, les liaisons de
workspace, les refus, le vault par défaut, `openVaults`, `vaultReach`, le vault de référence et toute clé
ajoutée par une version plus récente survivent intacts.

**Elle bloque plutôt que de deviner** face à : un UUID en double, un répertoire enregistré qui n'est pas
sur cette machine, et un fichier d'identité illisible. Rien n'est migré en silence pendant que d'autres
entrées sont abandonnées.

**Reprendre.** Aucune transaction ne couvre 27 dossiers répliqués par Drive et un fichier local, l'exécution
est donc journalisée : le journal est écrit avant que quoi que ce soit soit créé, chaque identité est
créée de façon conditionnelle puis enregistrée, et tout est relu avant que la configuration ne soit
réécrite *en dernier*. Une exécution interrompue laisse des vaults porteurs d'identités et une
configuration qui ne pointe pas vers elles — sans danger, puisque rien ne lit une identité tant que la
configuration ne la référence pas. Une reprise réutilise les identités déjà créées et ne crée jamais un
second UUID pour un dossier qui en a un, lequel est peut-être déjà sur l'autre machine. **Rien n'est jamais
annulé à l'aveugle.**

**Revenir en arrière.** Restaurez la sauvegarde de configuration que l'exécution laisse à côté de
`config.json`. N'exécutez pas un router plus ancien, qui écrit, contre une configuration migrée : il ne
connaît pas `vaultsById` et ne la respectera pas.

**Restaurer une configuration sur une autre machine** duplique `installId`. Ce n'est pas détecté
automatiquement — un nom de machine différent ne prouve rien (voir §5) — réinitialisez donc
l'installation volontairement si vous faites cela.

---

## 8. Quand un port a changé et que le vault est « passé hors ligne »

Lire `data.json` ne demande aucun serveur, une dérive est donc visible alors qu'Obsidian est fermé.
`list_vaults` avec `detail: "full"` la signale dans `portDiagnostics[]`, et chaque vault porte un verdict
`reachability` qui dit dans laquelle de huit situations il se trouve (le résumé par défaut ne conserve ce
verdict que pour un vault qui n'est pas sain).

**Le router a déjà suivi le nouveau port.** Rafraîchir son propre enregistrement est un acte séparé et
explicite, qui écrit dans le registre et jamais dans un vault :

```bash
node scripts/setup-vault.mjs --sync-port-registry
```

« Ouvrir ce vault dans Obsidian » n'est suggéré que là où cela peut fonctionner. Cela ne peut pas
reprendre un port à un autre processus, ne peut pas rafraîchir une clé qu'un serveur actif refuse, et
n'est pas nécessaire pour lire un fichier de configuration.

**Aucun message n'accuse la synchronisation d'une dérive.** Drive est une cause plausible ; une cause
plausible présentée comme un fait, c'est la façon dont on cesse de chercher la vraie.

**Après avoir modifié à la main les réglages d'un plugin,** rechargez le plugin Local REST API (ou rouvrez
le vault) : le router lit le fichier, mais le plugin ne lie que ce qu'il a lu au démarrage.

---

## 9. Hors périmètre, volontairement

Renuméroter les ports en clair des vaults existants, et toute réécriture de liens que cela exigerait. Les
liens externes — courriels, transcriptions, favoris — sont hors de portée d'une telle réécriture, c'est
pourquoi la décision D1 a tenu toute l'opération hors de cette version. Sont également hors périmètre : un
proxy ou une redirection pour les anciens ports ; des ports différents par machine pour un même vault
synchronisé ; un service central d'allocation ; toute garantie mathématique contre les collisions entre
installations indépendantes ; l'identification par adresse MAC ; et une recherche exhaustive sur tous les
disques d'un vault déplacé.
