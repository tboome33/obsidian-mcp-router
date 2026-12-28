# Assistant de création de vault — mode d'emploi (indépendant du harness)

🇬🇧 [Read this page in English](vault-wizard.md)

Ce manuel est destiné à un agent LLM qui n'a PAS de système de skills (Codex, Hermes,
Deepseek, un client MCP brut…) : il le lit pour piloter l'assistant guidé de création
de vault. La skill Claude Code [`meta-attach-vault`](../skills/meta-attach-vault/SKILL.md)
est une façade posée sur le même moteur ; ce mode d'emploi est l'autre.
**L'assistant vit dans les DONNÉES du plan, pas dans le harness** — ainsi, tout
agent capable d'appeler les deux outils MCP (ou de lancer la CLI) peut créer un vault
entièrement configuré en un seul parcours guidé.

## Avant de commencer : le vault est-il déjà enregistré ?

Si l'utilisateur nomme un vault qui **existe déjà** dans `list_vaults`, ce mode
d'emploi ne s'applique pas. Il n'y a rien à provisionner — tout le travail est la
liaison côté workspace, et il tient en une seule commande idempotente lancée depuis
le répertoire du workspace :

```bash
obsidian-mcp-router --attach <primary-slug> [--also <secondary-slug>]...
```

(Repli si le binaire n'est pas dans le PATH : `node <router-repo>/scripts/setup-vault.mjs --attach <slug> ...`.)

Elle écrit la liaison dans le `.env`, active le plugin du router dans `.claude/settings.json`
(**sans lequel le `.env` reste sans effet** — aucun hook ne s'exécute), génère un bloc `CLAUDE.md`
qui nomme les vaults, et protège le `.gitignore`. Ensuite, l'utilisateur redémarre son agent dans
ce workspace.

**Plusieurs vaults** : le router rattache UN vault par workspace. Les vaults passés avec `--also`
sont documentés dans le bloc généré mais ne sont PAS chargés automatiquement — atteignez-les en
les nommant (`vault: "<slug>"`) à chaque appel. La défaillance est silencieuse : omettre `vault:`
lit et écrit dans le vault principal sans aucune erreur.

Ne continuez ci-dessous que si le vault n'existe **pas** encore.

## Architecture (3 couches)

```
Couche 2 · Façades      skill meta-attach-vault (Claude)  ·  CE mode d'emploi (tout harness)
Couche 1 · Outils MCP   plan_vault (lecture seule)        ·  provision_vault (application en une fois)
Couche 0 · Moteur       scripts/setup-vault.mjs (flags, scriptable, testé)
```

Les deux outils MCP pilotent la MÊME CLI de la couche 0, il y a donc une seule source
de vérité. Si les outils ne sont pas disponibles (voir *Garde-fous de sécurité*
ci-dessous), pilotez directement la couche 0.

## Le déroulement (les valeurs par défaut d'abord)

1. **Proposez un chemin de vault par défaut.** Convention : `C:\VAULTS\<Name>` (Windows) ou
   `~/VAULTS/<Name>` (POSIX) — EN DEHORS de tout workspace de code, pour que le `.env` du vault
   (qui contient la clé d'API) ne soit jamais commité avec le code.
2. **Appelez `plan_vault`** (lecture seule, aucune modification) pour calculer le plan
   par défaut complet et le questionnaire :
   ```json
   plan_vault({ "path": "C:\\VAULTS\\MyProject", "linkWorkspace": "C:\\dev\\my-project" })
   ```
   Il renvoie :
   - `defaults` — `{ name, slug, path, source, plugins:{profile,resolved}, theme, wikiMode, claudeWorkspace, open, probe, gitInit }`
   - `questions[]` — chacune `{ id, label, description, options:[{id,label,description,isDefault}] }`. Elles comprennent les **5 modes de wiki avec leurs explications**, les **thèmes installés dans la source**, les **vaults enregistrés dont vous pouvez copier la configuration** et les **profils de plugins**.
   - `warnings[]` — `slug-collision`, `path-outside-known-roots`, `no-known-roots`, `theme-blocked`, `domain-no-sections`, `source-error`.
   - `steps[]` — la liste ordonnée de ce que fera le provisionnement.
   - `context` — `{ flow, gitPresent, knownRoots, copyableVaults, availableThemes }`.
3. **Présentez le plan en une ligne** et demandez à l'utilisateur de l'accepter ou d'ajuster un point :
   > Plan : vault « MyProject » → C:\VAULTS\MyProject · source : référence · plugins : recommandés (7) · mode wiki : code · slash commands dans le workspace : oui. D'accord, ou voulez-vous ajuster (nom / emplacement / source / plugins / thème / mode wiki) ?
4. **En cas d'ajustement**, rappelez `plan_vault` avec les arguments modifiés pour prévisualiser
   le nouveau plan. Présentez les listes d'options de `questions` telles quelles (elles portent les
   descriptions). Pour le **mode wiki `domain`**, traduisez vous-même la description en une ligne
   du domaine donnée par l'utilisateur en une liste plate `wikiMode.sections` — le moteur ne fait
   que la mettre en place (il n'exécute jamais d'IA).
5. **Appelez `provision_vault`** une fois avec les réponses acceptées et la suite automatisée :
   ```json
   provision_vault({
     "path": "C:\\VAULTS\\MyProject", "linkWorkspace": "C:\\dev\\my-project",
     "claudeWorkspace": true,
     "source": { "kind": "reference" }, "plugins": { "profile": "recommended" },
     "wikiMode": { "mode": "code" },
     "open": true, "probe": true
   })
   ```
   Il renvoie un rapport étape par étape, plus `port`, `insecurePort`, `openUri`, `probeResult`,
   `hooksWired: false`. `open: true` lance Obsidian ; `probe: true` interroge le port
   REST (échec attendu tant que l'utilisateur n'a pas fait confiance à l'auteur).
6. **Indiquez à l'utilisateur les deux gestes manuels incompressibles** : (a) cliquer sur **« Trust
   author and enable plugins »** (faire confiance à l'auteur et activer les plugins) dans Obsidian ;
   (b) **redémarrer le harness** pour qu'il prenne en compte le nouveau vault. Si le test avait
   échoué, relancez avec `probe: true` après le clic Trust author pour confirmer que tout est au vert.

## Les 5 modes de wiki

| id | pour | sections d'index préremplies |
|---|---|---|
| `personal` | second cerveau | People, Concepts, Decisions, References, Projects |
| `research` | étudier un sujet | Papers, Concepts, Hypotheses, Methodology, Findings |
| `business` | une entreprise | Competitors, Clients, Decisions, Stakeholders, Meetings |
| `code` | lié à un dépôt | Codebases, Architecture Decisions (ADR), Runbooks, Concepts |
| `domain` | sur mesure | la liste plate de sections que vous passez dans `wikiMode.sections` |

Par défaut : `code` quand un workspace est rattaché, sinon `personal`.

**Aucun mode ne préremplit de zone `Sessions`, et `domain` ne peut pas en passer une.** Les notes de
session vivent dans `wiki-meta/Sessions/`, écrites à raison d'un fichier par session par le hook
`session-auto-journal` — c'est leur emplacement depuis la v0.12.8, qui les a sorties de `wiki/`
pour que les journaux générés cessent de se mêler aux pages de contenu.
Jusqu'à la v0.92.0, le mode `code` préremplissait dans `catalog.md` une zone `## Sessions`
concurrente ; un agent qui cherchait où ranger un récapitulatif de session trouvait ce titre,
l'y classait, et le vault se retrouvait avec deux dossiers `Sessions` sans lien entre eux.
`partitionSeededAreas` (`src/helpers/session-folder-collision.mjs`) écarte désormais toute
zone préremplie dont le nom appartient à un dossier de `wiki-meta/` — y compris une zone qu'un LLM
compose pour `domain` — et avertit au lieu de la supprimer en silence. Les listes des modes
elles-mêmes se trouvent dans `src/helpers/wiki-mode-sections.mjs`, importable pour qu'un test puisse
lire l'objet réel au lieu d'analyser le source de cette CLI. Les vaults existants sont
repérés par le scan hors ligne du parc `node scripts/okf-projections.mjs --all-vaults`,
qui signale la collision vault par vault (et sort avec le code 1 dès qu'il y en a une) — et, depuis une
session, par `refresh_okf_projections` (tout appel explicite, `check: true` compris),
dont le bloc `sessions` est lu par le Check O de wiki-lint.

## Garde-fous de sécurité

- **`plan_vault` et `provision_vault` sont RÉSERVÉS AU LOCAL.** Sur un déploiement restreint ou
  multi-locataire (la variable d'environnement `OBSIDIAN_ROUTER_USER_ID` est définie — par exemple MCPHub),
  les DEUX outils sont absents de la liste des outils et refusés s'ils sont appelés par leur nom.
  `provision_vault` est aussi un outil d'écriture, `OBSIDIAN_ROUTER_READONLY` le masque donc
  également. Sur un tel router, **il n'existe aucun chemin de création de vault** — c'est voulu
  (un router partagé ne doit jamais écrire de vaults sur sa machine). Créez les vaults sur un router
  local et non restreint à la place.
- **`provision_vault` refuse tout chemin hors des racines de vaults connues** (le `vaultsRoot` de la
  configuration et les dossiers parents des vaults enregistrés), sauf si vous passez
  `allowOutsideRoots: true`. Il refuse en cas de doute : une configuration sans aucune racine refuse
  aussi un chemin arbitraire. `plan_vault` signale la même situation par un avertissement
  `path-outside-known-roots` / `no-known-roots`, vous pouvez donc demander à l'utilisateur
  d'autoriser la dérogation AVANT l'appel d'écriture.
- **`--from-vault` ne copie que la configuration.** `workspace.json` et les `data.json` contenant des
  identifiants ne sont jamais copiés ; le port REST et la clé d'API sont toujours régénérés.
  Cela vaut quelle que soit la couche qui l'appelle.

## Repli — piloter directement la couche 0

Si les outils MCP ne sont pas disponibles (router plus ancien, ou déploiement restreint où ils
sont masqués), lancez le moteur. La forme du plan est identique :

```bash
# Plan (lecture seule, JSON) :
node scripts/setup-vault.mjs "C:\VAULTS\MyProject" --link-workspace "C:\dev\my-project" --dry-run --json

# Provisionnement :
node scripts/setup-vault.mjs "C:\VAULTS\MyProject" --link-workspace "C:\dev\my-project" \
  --claude-workspace --wiki-mode code --open --probe
```

Référence complète des flags : `node scripts/setup-vault.mjs --help`.

### Correspondance entre les flags du moteur et les entrées des outils

| Entrée de l'outil | Flag de la CLI |
|---|---|
| `name` | `--name "<Display>"` |
| `source: { kind: 'from-vault', fromVault, withFolderTree }` | `--from-vault <slug\|path> [--with-folder-tree]` |
| `source: { kind: 'skeleton' }` | `--from-skeleton` |
| `source: { kind: 'bare' }` | `--bare` |
| `plugins: { profile, custom }` | `--plugins recommended\|minimal\|custom:a,b,c` |
| `wikiMode: { mode, sections }` | `--wiki-mode <mode> [--wiki-sections "A,B,C"]` |
| `theme` | `--theme "<name>"` *(enregistré, pas encore appliqué — Lot 2)* |
| `linkWorkspace` | `--link-workspace <path>` |
| `claudeWorkspace` | `--claude-workspace` |
| `open` / `probe` / `gitInit` | `--open` / `--probe [--probe-timeout N]` / `--git-init` |
| `allowOutsideRoots` | *(garde-fou propre à l'outil ; la CLI autorise toujours le chemin)* |

## Hors périmètre

- Aucune copie du **contenu** de `wiki/` avec `--from-vault` (structure et configuration seulement).
- Pas de `git init` du vault par défaut (à demander avec `--git-init` — les vaults vivent souvent
  sur Google Drive / iCloud).
- L'application de `--theme` est reportée au chantier des thèmes du Lot 2.
