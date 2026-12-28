# Mise en place du vault de référence

🇬🇧 [Read this page in English](reference-vault-setup.md)

> Comment créer le **vault de référence** à partir duquel `setup-vault.mjs` clone quand il prépare de nouveaux vaults.

## Voie rapide (recommandée pour les nouvelles installations)

```bash
node scripts/setup-vault.mjs --bootstrap-reference <path-to-new-reference>
```

Ce que cela fait :

1. Refuse si le chemin existe et n'est pas vide (contournable avec `--force`).
2. Clone dans ce chemin le squelette livré [`templates/reference-vault-skeleton/`](../templates/reference-vault-skeleton/) — `.obsidian/community-plugins.json` (la liste des plugins à activer), `.smart-env/smart_env.json` (avec le champ de clé d'API vide), `CLAUDE.md` (règles de navigation du LLM-wiki), `wiki-meta/{catalog,journal,hot,overview}.md` (ossature).
3. Télécharge le plugin **MCP Router Bridge** depuis `https://github.com/tboome33/obsidian-mcp-router-bridge/releases/latest/download/` dans `<path>/.obsidian/plugins/mcp-router-bridge/`. Le plugin bridge est le seul plugin requis qui ne figure pas dans la place de marché d'Obsidian — les autres s'installent depuis Obsidian lui-même.
4. Enregistre le chemin comme `referenceVault` dans `~/.claude/obsidian-mcp-router/config.json`. (La validation est reportée jusqu'à ce que vous lanciez `--init-reference` à l'étape 8.)

Ensuite, à la main :

5. Ouvrez le chemin dans Obsidian → Trust the vault (faire confiance au vault). Obsidian voit les identifiants dans `.obsidian/community-plugins.json`, ne trouve pas les dossiers des plugins de la place de marché, et vous propose de les installer. Cliquez sur Install au moins pour : **Local REST API**, **Smart Connections**, **Templater**, **Quiet Outline**. (Le plugin bridge est déjà en place depuis l'étape 3.)
6. Activez-les dans Settings → Community plugins.
7. Redémarrez Obsidian pour que Local REST API génère son certificat TLS.
8. Finalisez :

```bash
node scripts/setup-vault.mjs --init-reference <path-to-new-reference>
```

Cette commande vérifie que les plugins requis sont présents et réserve le port. À partir de là, `setup-vault.mjs <other-vault>` prépare tout nouveau vault en le clonant depuis cette référence.

La suite de ce document explique la **procédure manuelle** (le chemin long), les choix de conception qui conduisent à garder le vault de référence hors du dépôt, et le dépannage. Lisez-la si vous voulez personnaliser le squelette ou comprendre la mécanique.

---

## Qu'est-ce que le vault de référence ?

Le vault de référence est un **vault Obsidian ordinaire** conservé sur le disque, que [`scripts/setup-vault.mjs`](../scripts/setup-vault.mjs) utilise comme source de vérité quand il prépare un nouveau vault. Quand vous lancez `setup-vault.mjs <new-vault>`, le script :

1. Clone les **dossiers de plugins** du `.obsidian/plugins/` du vault de référence dans le nouveau vault.
2. Clone `community-plugins.json` (pour que les plugins clonés soient activés d'avance).
3. Clone `.smart-env/`, `.claude/` et tous les fichiers de premier niveau (`README.md`, les PDF de référence rapide, etc.) que vous avez placés à la racine de la référence.
4. **Régénère** les secrets propres à chaque vault (port + clé d'API) pour `obsidian-local-rest-api/data.json`.
5. Écrit un `.env` et un `.mcp.json` neufs à la racine du nouveau vault.

Cela veut dire qu'une fois votre référence correctement préparée, **une seule fois**, chaque nouveau vault que vous préparez avec le script est pleinement opérationnel dès le premier lancement.

## Pourquoi il vit hors du dépôt du router

Le vault de référence n'est **volontairement pas** commité dans ce dépôt, bien que `setup-vault.mjs` le lise. Trois raisons :

1. **Les secrets** : `obsidian-local-rest-api/data.json` contient un certificat TLS + une clé privée + une clé d'API en clair. Commiter cela dans un dépôt git, quel qu'il soit, est un vecteur de fuite — même les dépôts privés peuvent être recopiés, forkés ou divulgués par un accès mal configuré.
2. **Le code tiers** : les fichiers `main.js` des plugins sont des artefacts construits de projets séparés (Smart Connections, Templater, le plugin bridge) sous leurs propres licences (MIT, GPL-3.0). Les redistribuer dans ce dépôt mélangerait les licences.
3. **La séparation des rôles** : le router est un outil d'exécution ; la référence est un contenu d'amorçage. Les tenir à part laisse chacun évoluer à son rythme — vous pouvez mettre à jour Templater sans toucher à la version du router.

Le router ne conserve qu'un chemin vers lui : `referenceVault` dans `~/.claude/obsidian-mcp-router/config.json`.

## Où le placer

Par convention : sous la racine de vos vaults, avec un point au début pour que le sélecteur « open vault » d'Obsidian ne le mélange pas à vos vrais vaults.

| Système | Chemin suggéré |
|---|---|
| Windows | `C:\VAULTS\.template` |
| macOS | `~/Vaults/.template` |
| Linux | `~/vaults/.template` |

Le chemin est libre — ce qui compte, c'est qu'il soit **stable** (vous ne le déplacez pas) et **lisible** par l'utilisateur qui lance `setup-vault.mjs`.

## Plugins requis

Deux plugins ne sont pas négociables. `setup-vault.mjs` refuse de préparer un vault si l'un des deux manque dans la référence.

### 1. Local REST API

Fournit le point d'accès HTTPS que le router appelle.

- **Source** : Community plugins d'Obsidian → « Local REST API » par Adam Coddington
- **Identifiant du plugin (nom du dossier)** : `obsidian-local-rest-api`
- **Pourquoi il est requis** : chaque outil du router finit par atteindre une route de ce plugin.

Installez-le depuis Obsidian : Settings → Community plugins → Browse → cherchez « Local REST API » → Install → Enable.

### 2. MCP Router Bridge

Ajoute deux routes personnalisées par-dessus Local REST API : `/search/smart` (recherche sémantique via Smart Connections) et `/templates/execute` (exécuter un template Templater). Sans lui, ces deux outils du router renvoient 404.

- **Source** : <https://github.com/tboome33/obsidian-mcp-router-bridge> (installation manuelle — pas encore dans la place de marché des plugins communautaires)
- **Identifiant du plugin (nom du dossier)** : ⚠️ **`mcp-router-bridge`** (sans préfixe `obsidian-`)
- **Pourquoi il est requis** : il rend possibles `search_smart` et `execute_template`.

> ⚠️ **Piège de nommage critique** : le dépôt GitHub s'appelle `obsidian-mcp-router-bridge`, mais le `manifest.json` du plugin déclare `"id": "mcp-router-bridge"`. Obsidian exige que le **nom du dossier corresponde à l'identifiant du manifeste**, donc le dossier sous `.obsidian/plugins/` doit être `mcp-router-bridge` — et non `obsidian-mcp-router-bridge`. Si vous gardez le nom du dossier du dépôt cloné, le plugin ne se chargera pas et `setup-vault.mjs` échouera avec `Required plugin missing in reference vault`.

Procédure d'installation manuelle :

```bash
# Cloner le dépôt
git clone https://github.com/tboome33/obsidian-mcp-router-bridge /tmp/bridge
cd /tmp/bridge

# Construire (si main.js n'est pas déjà construit)
npm install
npm run build

# Copier les artefacts construits dans le vault de référence, sous le bon nom de dossier
mkdir -p "<REFERENCE_VAULT>/.obsidian/plugins/mcp-router-bridge"
cp main.js manifest.json "<REFERENCE_VAULT>/.obsidian/plugins/mcp-router-bridge/"
# (styles.css s'il est présent)
```

Activez-le ensuite dans Obsidian : Settings → Community plugins → activez « MCP Router Bridge ».

## Plugins facultatifs

Ils sont clonés s'ils sont présents dans la référence, ignorés sans message sinon. La liste
de clonage est **déduite du `.obsidian/community-plugins.json` du vault de référence
lui-même** (les plugins qu'Obsidian y a activés) — donc tout ce que vous activez dans votre
référence se propage automatiquement aux nouveaux vaults. Les exemples ci-dessous sont des
choix courants ; votre référence peut en activer d'autres.

| Plugin | Identifiant | Source | Pourquoi facultatif |
|---|---|---|---|
| Smart Connections | `smart-connections` | Community plugins → « Smart Connections » par Brian Petro | Nécessaire pour que `search_smart` renvoie réellement des résultats — mais `setup-vault.mjs` n'échoue pas sans lui (le plugin bridge répond proprement 503 si Smart Connections n'est pas chargé). |
| Templater | `templater-obsidian` | Community plugins → « Templater » par SilentVoid13 | Nécessaire pour `execute_template`. Beaucoup d'utilisateurs n'utilisent pas du tout Templater. |
| Dataview | `dataview` | Community plugins → « Dataview » | Non utilisé par le router aujourd'hui, mais souvent installé dans les vaults. Le cloner depuis la référence évite une installation manuelle vault par vault. |
| Bases | `obsidian-bases` | Community plugins → « Bases » | Même raison — clonage par commodité. |

Il n'y a plus de liste codée en dur : la résolution se trouve dans
[`scripts/plugin-resolver.mjs`](../scripts/plugin-resolver.mjs)
(`resolvePluginsToClone`), qui réunit les plugins activés de la référence et les
deux plugins REQUIS (`obsidian-local-rest-api`, `mcp-router-bridge`).

## Que mettre d'autre dans la référence

Au-delà des plugins, tout ce que vous placez à la racine du vault de référence est cloné dans chaque nouveau vault. Candidats utiles :

- `README.md` — document d'accueil qui explique le router lui-même (pratique quand vous ouvrez un vault neuf et voulez vous rafraîchir la mémoire).
- `CLAUDE.md` — instructions globales de Claude Code que vous voulez dans chaque vault.
- `quick-reference-en.pdf` / `quick-reference-fr.pdf` — aide-mémoire imprimables pour le router.
- `.claude/` — réglages de projet de Claude Code (outils autorisés d'office, hooks, etc.). Le script le clone tel quel.
- `.smart-env/` — configuration de Smart Connections (choix du modèle, paramètres des embeddings). Cloné, mais le cache d'embeddings propre à chaque vault n'est **pas** copié — il est reconstruit à la première indexation.
- `roadmap.md`, `wiki/`, `rules/` — toute convention de niveau vault que vous voulez partager.

Ce qu'il ne faut **pas** mettre :
- Du contenu propre à un vault (notes, journaux quotidiens) — cela annule l'intérêt d'un modèle.
- Des plugins périmés ou expérimentaux — ils se propageront à chaque nouveau vault.

## Préparation pas à pas

### 1. Créer le vault vide

```bash
# Remplacez par le chemin choisi (voir « Où le placer » ci-dessus)
mkdir -p "C:/VAULTS/.template"
```

### 2. L'ouvrir dans Obsidian

File → Open another vault → parcourez jusqu'au nouveau dossier → « Trust the vault » quand on vous le demande.

### 3. Installer les plugins requis

- Settings → Community plugins → activez Community plugins
- Browse → installez **Local REST API**, **Smart Connections**, **Templater**
- Installez à la main **MCP Router Bridge** comme décrit ci-dessus (vérifiez que le dossier s'appelle `mcp-router-bridge`, et non `obsidian-mcp-router-bridge`)
- Activez les quatre dans Settings → Community plugins

### 4. Configurer Local REST API

- Settings → Local REST API → notez la clé d'API et le port HTTPS générés automatiquement. Le script de préparation en régénérera de neufs pour les vaults clonés ; les valeurs propres à la référence sont conservées pour le vault de référence lui-même.
- Redémarrez Obsidian une fois pour vous assurer que le certificat est bien inscrit dans `data.json`.

### 5. Enregistrer la référence auprès du router

```bash
node "<path-to-this-repo>/scripts/setup-vault.mjs" --init-reference "C:/VAULTS/.template"
```

Cette commande écrit `referenceVault` dans `~/.claude/obsidian-mcp-router/config.json` et ajoute une entrée `portRegistry` pour que la référence soit elle-même joignable par le router (nommée `template` par défaut).

### 6. Vérification

```bash
node "<path-to-this-repo>/scripts/setup-vault.mjs" --status
```

Sortie attendue :

```
Reference vault: /path/to/.template
Configured vaults:
  27124  /path/to/.template
```

## Préparer un nouveau vault

Une fois la référence en place :

```bash
node "<path-to-this-repo>/scripts/setup-vault.mjs" "<new-vault-path>"
```

Le script va :
- Attribuer le prochain port libre (à partir de `portStart`, 27124 par défaut)
- Générer une clé d'API neuve pour le nouveau vault
- Cloner tous les plugins requis + facultatifs depuis la référence
- Écrire `.env`, `.mcp.json`, et mettre à jour `.gitignore` à la racine du nouveau vault
- Enregistrer le vault dans `portRegistry`

Ouvrez le nouveau vault dans Obsidian, faites-lui confiance, vérifiez que les plugins sont activés — c'est fini.

Pour écraser une préparation partielle existante, passez `--force`. Pour régénérer sur place le port + la clé d'API, passez `--regenerate`. Pour reprendre dans un vault existant les plugins nouvellement ajoutés à la référence sans toucher à ses identifiants, passez `--sync-plugins`.

## Mettre à jour la référence

Quand un plugin du vault de référence est mis à jour (via Community plugins → Update available), la nouvelle version se trouve dans le `.obsidian/plugins/<plugin-id>/` de la référence. Les vaults déjà préparés ne sont **pas** mis à jour automatiquement — ils ont leurs propres copies. Pour propager la mise à jour, relancez sur chaque vault :

```bash
node scripts/setup-vault.mjs "<vault-path>" --sync-plugins --force
```

## Dépannage

### `Required plugin missing in reference vault: mcp-router-bridge`

Le dossier sous `.obsidian/plugins/` porte un autre nom (très probablement `obsidian-mcp-router-bridge`, copié directement depuis le nom du dépôt GitHub). Renommez-le :

```bash
mv "<reference>/.obsidian/plugins/obsidian-mcp-router-bridge" \
   "<reference>/.obsidian/plugins/mcp-router-bridge"
```

Vérifiez aussi que le `manifest.json` qu'il contient a bien `"id": "mcp-router-bridge"` — si vous avez cloné une ancienne version où l'identifiant était déjà `obsidian-mcp-router-bridge`, corrigez aussi l'identifiant, sinon Obsidian ne chargera pas le plugin.

### `Vault has existing port 27124 but that port is already registered to <reference>`

Vous avez lancé `setup-vault.mjs <vault>` après qu'une exécution partielle précédente a laissé dans le nouveau vault un `data.json` périmé pointant sur le port 27124. Passez `--regenerate` pour attribuer un port et une clé d'API neufs :

```bash
node scripts/setup-vault.mjs "<vault-path>" --regenerate
```

### Le plugin apparaît dans `.obsidian/plugins/` mais Obsidian ne le voit pas

Le nom du dossier doit correspondre exactement à l'identifiant du manifeste, **en respectant la casse sous Linux/macOS**. Vérifiez avec :

```bash
cat "<vault>/.obsidian/plugins/<folder>/manifest.json" | grep '"id"'
```

Si l'identifiant et le nom du dossier divergent, renommez le dossier pour qu'il corresponde à l'identifiant (le manifeste fait autorité).

### `setup-vault.mjs` clone les plugins mais ils ne sont pas activés dans le nouveau vault

Vérifiez que le `community-plugins.json` du vault de référence liste tous les identifiants de plugins que vous voulez activés. Le script copie ce fichier tel quel. Si un plugin est dans le dossier `plugins/` de la référence mais absent de `community-plugins.json`, il sera cloné mais pas activé automatiquement.

### Un vault a été provisionné dans deux dossiers

**Symptôme.** Après le provisionnement d'un vault dont le chemin contient un caractère non ASCII, deux
dossiers existent côte à côte — celui que vous avez demandé, et un autre dont le nom semble mal
tapé : `La méthode LICARES` et `La mÃ©thode LICARES`. L'exécution a annoncé un succès sans aucun
avertissement. Le vrai dossier contient la configuration, l'ossature `wiki/` et `.env` ; le jumeau
contient tout ce qui a été *cloné en arborescence* — les plugins, les thèmes, `Documentation/`,
`.claude/`, le cache d'embeddings.

**Cause.** La fonction `fs.cpSync` de Node décodait sa destination à travers la page de codes ANSI de
Windows, si bien que les octets UTF-8 de l'accent étaient réinterprétés puis réencodés. Corrigé en
v0.94.3 : toute copie d'arborescence passe désormais par `src/helpers/copy-tree.mjs`, et le
provisionnement refuse d'annoncer un succès quand un dossier jumeau existe. **Un vault provisionné
avant v0.94.3 n'est pas réparé par la mise à niveau** — les dossiers sont déjà sur le disque.
Réparez-le une fois, à la main :

1. **Fermez Obsidian** sur les deux dossiers, et arrêtez le router (ou la session qui l'utilise).
2. **Déplacez le contenu du jumeau dans le vrai vault.** Les deux ensembles ne se recouvrent pas, rien
   n'est donc écrasé ; vérifiez ensuite qu'il ne reste que des dossiers vides.
3. **Réécrivez le fichier d'identifiants.** Le
   `.obsidian/plugins/obsidian-local-rest-api/data.json` du jumeau est celui du *modèle*, port, clé
   d'API et certificat compris — ne le gardez pas. Supprimez-le et relancez le provisionneur avec
   `--force`, qui écrit un port neuf, une clé neuve et aucun bloc `crypto`. Local REST API fabrique un
   nouveau certificat à son prochain démarrage.
4. **Reconstruisez `community-plugins.json`.** Il a été écrit pendant que les plugins étaient dans le
   jumeau, il vaut donc `[]`. La relance avec `--force` le remplit à nouveau à partir des plugins
   désormais présents.
5. **Vérifiez le port en clair.** Dans `~/.claude/obsidian-mcp-router/config.json`, le `ports.http` du
   vault peut valoir `null` (rien n'avait été écrit qu'il puisse enregistrer). La relance avec
   `--force` le renseigne ; vérifiez qu'il correspond à `insecurePort` dans le `data.json` du vault.
6. **Supprimez le dossier jumeau** une fois qu'il ne contient plus rien que vous n'ayez déplacé.

```bash
node scripts/setup-vault.mjs "<real-vault-path>" --force
```

### Un vault partage le certificat TLS du vault de référence

Jusqu'à v0.94.3, le provisionneur réécrivait le port et la clé d'API d'un vault cloné mais laissait le
bloc `crypto` de `.obsidian/plugins/obsidian-local-rest-api/data.json` exactement tel que le vault de
référence l'avait écrit — si bien que chaque vault cloné depuis un même modèle présentait le même
certificat auto-signé et détenait la même clé privée RSA. Les nouveaux vaults ne sont plus concernés
à partir de v0.94.3 ; **les vaults existants gardent le bloc avec lequel ils ont été créés**, parce que
réécrire le certificat actif d'un vault en service est une décision de l'opérateur, pas du
provisionneur.

Pour savoir si un vault est concerné, comparez son bloc `crypto` à celui du vault de référence. Pour en
corriger un, fermez Obsidian sur ce vault, supprimez la clé `crypto` de ce `data.json` (laissez
`port`, `insecurePort` et `apiKey` tels quels), puis rouvrez le vault — le plugin régénère la paire. Le
port HTTPS n'est accessible qu'en boucle locale et la route `/open` en clair ne donne aucun droit de
lecture ni d'écriture ; cela vaut donc la peine d'être fait posément plutôt qu'en urgence.

## Voir aussi

- [`scripts/setup-vault.mjs`](../scripts/setup-vault.mjs) — le script lui-même, bien commenté
- [`examples/config.example.json`](../examples/config.example.json) — schéma complet de `~/.claude/obsidian-mcp-router/config.json`
- [`docs/architecture.md`](./architecture.fr.md) — comment le router utilise cette configuration à l'exécution
- [Code source du plugin bridge](https://github.com/tboome33/obsidian-mcp-router-bridge) — manifeste, installation, routes REST enregistrées
