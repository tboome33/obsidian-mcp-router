# Architecture

🇬🇧 [Read this page in English](architecture.md)

## Vue d'ensemble

```
┌─────────────┐
│   Claude    │
│  Desktop /  │
│    Code     │
└──────┬──────┘
       │ stdio (MCP)
       ▼
┌──────────────────────┐
│ obsidian-mcp-router  │   src/index.mjs
│   (processus Node)   │
│                      │
│  lit config.json     │   src/registry.mjs
│  répartition HTTPS   │   src/rest-client.mjs
└──┬────────┬────────┬─┘
   │        │        │
   ▼        ▼        ▼
:27xxx   :27xxx   <URL distante>
vault A  vault B   QNAP / VPS / tunnel
(REST)   (REST)    (REST via LAN/WAN)
```

Le router est un **répartiteur sans état** (*stateless fan-out*) : chaque appel d'outil MCP est traduit en un ou plusieurs appels HTTPS vers les instances concernées d'Obsidian Local REST API. Il n'y a, dans le processus, ni base de données, ni cache de notes, ni copie du contenu des vaults. Le seul état qui survit d'un appel à l'autre est un **état de contrôle** propre à la session — le verrou sur un seul vault (`lock_vault`) et le mode d'enrichissement automatique — plus les artefacts dérivés que certains outils écrivent **dans le vault lui-même** (par exemple le JSON du graphe de connaissances produit par `build_wiki_graph`), où ils restent visibles et reconstructibles.

## Le trajet des données pour un appel typique

1. Claude appelle un outil, par exemple `get_file({ vault: "tradingview", path: "Sessions/2025-05-02.md" })`.
2. `src/tools/get-file.mjs` cherche le vault par son nom dans le registre.
3. `src/rest-client.mjs` envoie `GET https://127.0.0.1:<port>/vault/Sessions/2025-05-02.md` avec la clé d'API du vault comme jeton Bearer.
4. Le plugin Local REST API d'Obsidian répond avec le contenu du fichier.
5. Le router emballe le résultat dans un bloc MCP `content` et le renvoie.

## Résolution du registre

`src/registry.mjs` est la seule pièce qui connaît les sources de configuration. Il y en a trois, fusionnées dans l'ordre :

1. **`portRegistry`** — les vaults locaux. Leur clé d'API est lue dans le `.obsidian/plugins/obsidian-local-rest-api/data.json` de chaque vault, de sorte que **le router est toujours synchronisé avec ce que `setup-vault.mjs` a provisionné** — aucune base de données séparée à maintenir alignée.
2. **`remoteVaults`** — des entrées explicites `{ name, baseUrl, apiKey, ... }`, reprises telles quelles.
3. **Les variables d'environnement `VAULT_<NAME>`** — un vault entièrement défini dans une variable d'environnement (JSON), modifiable depuis le tableau de bord d'un hub (par exemple MCPHub). Fusionnées en dernier ; elles remplacent tout vault de même nom.

Chaque source produit des descripteurs `vault` :

```ts
{
  name: string;
  type: 'local' | 'remote';
  baseUrl: string;
  apiKey: string | null;
  tlsInsecure: boolean;
  timeoutMs: number;        // 5000 en local, 10000 à distance par défaut
  path?: string;            // seulement pour les vaults locaux
  description?: string;
  missingApiKey?: boolean;
}
```

Les vaults listés dans `disabledVaults` sont ignorés (et signalés comme tels par `list_vaults`). Les instances à portée limitée ou multi-locataires appliquent en plus la liste blanche `OBSIDIAN_ROUTER_ALLOWED_VAULTS` et, quand `OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK=true`, refusent de démarrer si l'hôte du baseUrl d'un vault servi n'est ni en boucle locale ni à l'intérieur du maillage WireGuard.

Le **vault par défaut** est déterminé par une cascade à 5 niveaux (du plus prioritaire au moins prioritaire) : variable d'environnement `OBSIDIAN_ROUTER_DEFAULT_VAULT` → détection automatique de `VAULT_PATH` depuis le `.env` du workspace → `config.defaultVault` → premier vault local en bon état → premier vault actif de n'importe quel type.

## La surface d'outils

Le catalogue du router contient **62 outils MCP** : découverte des vaults et contrôle de session (11), lecture et recherche (4), l'index de recherche local BM25 (1), écriture et édition chirurgicale (9), exécution de Templater (1), conversion de documents et extraction d'assets (13), aides à l'ingestion web (4), le registre des sources (2), l'audit des conventions et les règles servies (2), graphe et contexte du wiki (7), projections OKF (1), liens et navigation (3), et l'assistant de création de vault (4). Le guide complet des fonctions, lisible par un humain, se trouve dans [`docs/features/`](features/README.md) ; les tableaux compacts outil par outil sont dans le [README](../README.md).

Le compteur ci-dessus est vérifié en CI : `contracts/skill-capabilities.json` déclare ce que chaque skill lit, écrit et exige, et `npm run validate` échoue quand cette phrase, les pages des skills et le catalogue d'outils ne sont pas d'accord. Voir [Skill capability contracts](../README.md#skill-capability-contracts-contractsskill-capabilitiesjson) (les contrats de capacités des skills).

Trois portes à l'exécution réduisent la surface exposée selon le déploiement (`computeExposedTools` dans `src/index.mjs`) :

- `OBSIDIAN_ROUTER_READONLY` masque tous les outils d'écriture ;
- `get_view_link` et `read_server_memory` n'apparaissent que si un view-agent est configuré (`OBSIDIAN_ROUTER_VIEW_AGENT_URL`) ;
- les déploiements restreints ou multi-locataires masquent les outils de provisionnement réservés au local (`provision_vault`).

Chaque outil accepte un argument facultatif `vault` ; quand il est omis, le router utilise le vault par défaut déterminé (ou le vault verrouillé quand l'isolation sur un seul vault est active). Deux valeurs spéciales sont acceptées par `search` et `search_smart` seulement (décidé dans `src/helpers/search-scope.mjs`), et toutes deux interrogent les vaults en parallèle avec `Promise.allSettled` (un seul vault hors ligne ne fait pas échouer tout l'appel). `vault: "@bound"` interroge le vault principal et les vaults secondaires de la liaison du workspace courant (ceux qui sont en pause ou non chargés sont laissés de côté et nommés dans `skipped` ; un vault lié qui a été interrogé et n'a pas répondu est nommé dans `unanswered` ; `coverageWarning` dit « INCOMPLETE » (incomplet) dans les deux cas) ; il est refusé dans un workspace sans liaison. `vault: "*"` interroge tous les vaults que la session peut atteindre ; dans un workspace qui a une liaison, il est refusé (catégorie d'erreur `permission`) sauf si l'appel porte `confirmAllVaults: true`, que l'agent ne peut poser qu'après avoir demandé à l'utilisateur et obtenu un oui explicite — c'est la portée de recherche par défaut, `ask` ; l'utilisateur peut régler la portée du workspace sur `auto` (aucun consentement nécessaire) ou `never` (refusé même avec lui) avec `set_search_scope_mode`, que le panneau des vaults propose ; un changement vers un mode plus permissif (`never` → `ask` → `auto`) exige `fromVaultPanel: true`, une marque que le hook `tool.call` du panneau refuse au modèle ; et `confirm_workspace_binding({ clear: true })` est refusé tant que la portée vaut `never`, comme l'est toute écriture de liaison qui ajouterait un vault sans la marque du panneau (la règle est à l'intérieur de `withBinding`, de sorte que tout code qui écrit une liaison y est soumis ; seul `confirm_workspace_binding` peut en dispenser). Sans liaison, `"*"` se comporte comme il l'a toujours fait. Les deux valeurs sont refusées quand le router est verrouillé. C'est une hygiène contre l'inadvertance, comme l'accessibilité et les paliers d'écriture, pas un contrôle d'accès.

## Pourquoi pas de cache ?

Les notes changent. Un cache agressif, ce sont des lectures périmées, qui corrompent sans bruit le contexte de Claude. Local REST API est assez rapide sur localhost pour qu'un cache soit inutile ; pour les vaults distants, la latence que l'utilisateur perçoit vient du réseau, pas de la relecture du fichier.

Le corollaire pour les données dérivées : tout ce que le router précalcule *bel et bien* (JSON du graphe de connaissances, digests) est écrit **dans le vault** comme un fichier normal, visible et reconstructible — jamais gardé comme un état caché du processus. Les outils qui lisent ces artefacts (par exemple `build_wiki_tour`, `get_page_neighbors`) le disent explicitement au lieu de faire semblant d'être à jour en direct.

## Gestion du TLS

Le plugin Local REST API est livré avec un certificat auto-signé (régénéré quand l'utilisateur clique sur « Regenerate certificate » dans les réglages). Sur `127.0.0.1`, c'est acceptable — mais Node refuse par défaut les certificats auto-signés. Chaque vault a un booléen `tlsInsecure` ; quand il vaut true, le router utilise un `undici.Agent` avec `connect: { rejectUnauthorized: false }`.

Pour les vaults distants exposés avec un vrai certificat TLS (par exemple derrière Caddy avec Let's Encrypt), mettez `tlsInsecure: false`. Pour un vault sur un réseau local hors ligne avec un certificat auto-signé, laissez `true` (vous faites de toute façon confiance au réseau).

## Modèle de processus

Le router est un unique processus Node lancé par Claude via stdio. Aucun serveur HTTP à lui. Aucun worker en arrière-plan. Chaque appel d'outil est bref et indépendant. Si le processus plante, Claude le relance au prochain appel.

Le même processus peut aussi tourner comme instance à portée limitée derrière un hub (MCPHub, `mcpo`, un proxy maison) pour des déploiements multi-locataires — il parle toujours stdio ; c'est le hub qui gère le transport réseau, l'authentification et la portée de chaque utilisateur (voir les variables d'environnement « scoped instance » dans le README).
