# Vaults distants

🇬🇧 [Read this page in English](remote-vaults.md)

Le router traite les vaults Obsidian locaux et distants de la même façon : il appelle simplement des adresses HTTPS. La seule différence est **qui fait tourner Obsidian**.

## Cas d'usage

- **Un vault sur iPad ou mobile**, exposé sur le réseau local ou via Tailscale. Obsidian sur iOS prend en charge les plugins communautaires depuis la v1.4+, donc Local REST API y fonctionne aussi.
- **Un vault hébergé sur un NAS** (par exemple un QNAP ou un Synology qui fait tourner Obsidian via Docker ou directement).
- **Machine du bureau ↔ machine de la maison** — gardez un seul client capable de lire le vault de l'une comme de l'autre.
- **Un VPS sans écran** — Obsidian tournant dans un conteneur Xvfb derrière un reverse proxy. Un cas de niche, mais qui marche.
- **Un serveur Linux qui diffuse Obsidian dans le navigateur avec Selkies, via WireGuard** — l'installation qu'utilise l'auteur de ce dépôt. Un kit prêt à l'emploi (un guide en anglais et en français, un `docker-compose.yml`, un `add-vault.sh` qui écrit aussi les règles de pare-feu, et un prompt qui demande à Claude Code d'installer le serveur pour vous) se trouve dans [`deploy/remote-vault/`](deploy/remote-vault/README.md).

## Étape 1 — exposer Local REST API au-delà de localhost

Par défaut, le plugin Local REST API n'écoute que sur `127.0.0.1`. Pour l'exposer à votre réseau local :

1. Ouvrez Obsidian sur la machine hôte.
2. Paramètres → Plugins communautaires → Local REST API → **activez « Bind to non-localhost »** (ou réglez `bindIp` sur `0.0.0.0` dans `data.json`).
3. Ouvrez le pare-feu sur le port choisi (par exemple 27125).
4. Depuis une autre machine, vérifiez avec `curl -k https://<host>:27125/`.

> ⚠️ **Sécurité** : tout appareil de votre réseau local qui contacte `https://<host>:27125/` et présente la clé d'API obtient un accès complet en lecture et en écriture à votre vault. Pour un réseau domestique de confiance, c'est acceptable. Pour tout autre cas, voyez « Étape 3 — production ».

## Étape 2 — ajouter le vault au router

### Depuis une conversation — `register_remote_vault`

Le chemin le plus rapide, et celui qui n'oblige pas à chercher un fichier JSON :

```
register_remote_vault({ name: "qnap", baseUrl: "https://192.168.1.11:27125", apiKey: "…" })
```

L'outil écrit l'entrée dans votre propre `config.json` — le même bloc que celui
décrit plus bas, avec les mêmes champs, validé avant d'être écrit : le nom ne
doit pas entrer en collision avec un vault que vous avez déjà, l'URL doit être
en http(s), et la clé n'est jamais renvoyée. L'outil est **réservé au local** :
il est absent des déploiements restreints (`OBSIDIAN_ROUTER_READONLY`,
`OBSIDIAN_ROUTER_ALLOWED_VAULTS` ou `OBSIDIAN_ROUTER_USER_ID` définis), où la
configuration est partagée par tous les appelants et où une session ne doit pas
ajouter un vault pour tout le monde.

Depuis la v0.106.0, la console **⚙ Administration** du panneau des vaults fait la
même chose à partir d'un formulaire (nom, IP, port, HTTP ou HTTPS, clé d'API et,
pour un vault distant, le port de son interface web), et refuse un vault distant
tant que WireGuard est désactivé. Son pendant, `unregister_vault({ name })`,
retire un vault : une entrée de `remoteVaults` est supprimée avec sa clé, un
vault local trouvé par son dossier est à la place ajouté à `disabledVaults` (ses
fichiers ne sont pas touchés), et l'appel est refusé tant qu'une liaison de
workspace nomme encore le vault.

### À la main

Modifiez `~/.claude/obsidian-mcp-router/config.json` et ajoutez une entrée à `remoteVaults` :

```json
{
  ...,
  "remoteVaults": [
    {
      "name": "qnap",
      "description": "Vault sur le NAS QNAP",
      "baseUrl": "https://192.168.1.11:27125",
      "apiKey": "<à copier depuis le fichier .obsidian/plugins/obsidian-local-rest-api/data.json de ce vault>",
      "tlsInsecure": true,
      "timeoutMs": 10000
    }
  ]
}
```

Redémarrez Claude Desktop. Lancez `list_vaults` pour confirmer que le nouveau vault est en ligne.

### Facultatif — `insecurePort`, et quand il vous apporte quelque chose (v0.79.0)

Treize outils renvoient un `clickToOpenUrl` : `http://127.0.0.1:<insecurePort>/mcp-router-bridge/open/<path>` (`/open/<path>` pour un bridge antérieur à la 0.10.0 — pour un vault distant, le router lit le préfixe dans la liste des routes de Local REST API, puisque le `/ping` du bridge ne répond qu'en loopback), un lien qui ouvre la note dans Obsidian. Pour un vault local, le router lit ce port dans le `data.json` du vault lui-même. Un vault distant n'a pas de disque à lire, le champ peut donc être déclaré à la place :

```json
{ "name": "qnap", "baseUrl": "https://127.0.0.1:27125", "apiKey": "…", "insecurePort": 27135 }
```

Copiez la valeur depuis le `data.json` de ce vault (`insecurePort`, et seulement si `enableInsecureServer` vaut `true`). `gen-remote-config.mjs` le fera pour vous, mais seulement si vous le demandez : `--with-click-to-open`. Ce n'est délibérément pas le comportement par défaut, et les deux paragraphes suivants expliquent pourquoi.

**Ce que signifie le déclarer.** Le lien émis est toujours `http://127.0.0.1:<insecurePort>/…`, jamais l'hôte de la `baseUrl` du vault. La route `/open` du bridge n'accepte que des adresses IP source en loopback (voir la décision du vault `click-to-open-access-modes`), et cette requête vient de *votre navigateur*, pas du router. La réussite d'un clic dépend donc d'une seule chose : **la personne qui lit la conversation est-elle assise devant la machine qui fait tourner l'Obsidian de ce vault ?** Le router ne peut pas voir votre topologie, et `baseUrl` ne répond pas à la question — elle décrit la manière dont le *router* atteint l'API REST, à travers un tunnel ou un réseau maillé, ce qui est un tout autre trajet.

**Déclarer `insecurePort`, c'est affirmer que le loopback que vos lecteurs résolvent est bien la machine qui fait tourner l'Obsidian de ce vault.** La configuration où cela se vérifie est un poste de travail unique qui fait tourner Obsidian, le router ou la session distante l'atteignant par un tunnel ancré sur ce même poste. Omettez ce champ sur un déploiement à plusieurs machines ou partagé, et aucun lien ne sera jamais émis.

**Si cette affirmation est fausse**, le clic atteint le loopback du lecteur et n'y trouve rien — ou trouve un *service local sans aucun rapport*, et lui transmet le chemin et le titre de section de la note. `/open` ne renvoie jamais le contenu d'un fichier, donc ce que la note **dit** n'est jamais divulgué. Mais un chemin peut nommer une personne ou une maladie, et c'est une divulgation réelle à ce qui occupe ce port sur cette machine. Pesez ce risque avant d'activer l'option pour un vault dont les noms de fichiers sont eux-mêmes sensibles.

### Vérifier cette affirmation en un clic

Le router ne peut pas le vérifier à votre place — il observe son propre trajet vers l'API REST, jamais le navigateur qui fera le clic. Mais **vous** le pouvez, depuis la machine qui compte, grâce à une route que le bridge sert déjà :

```
GET /ping?v=<nom du vault>   → 200 {"pong":true} si le nom correspond
                             → 404, corps vide, sinon
```

Elle est protégée en loopback comme `/open`, donc une seule requête règle deux questions à la fois : **le bridge répond depuis cette machine, et c'est bien le bridge de ce vault.**

`gen-remote-config.mjs --with-click-to-open` affiche un de ces liens pour chaque vault exporté. Ouvrez-le **depuis le navigateur qui suivra réellement vos liens** — pas forcément la machine que vous avez sous les yeux, si vous lisez via un bureau à distance ou sur un téléphone.

| Ce que vous voyez | Ce que cela signifie |
|---|---|
| **200 `{"pong":true}`** | ✅ le bridge de ce vault répond ici. Vos liens fonctionneront |
| **404** | ❌ un bridge répond sur ce port — mais celui d'un **autre vault**. Collision de ports : lancez `setup-vault.mjs --check-ports` |
| rien, une erreur, une page inconnue | ❌ ce n'est pas un bridge du tout |

Le cas 404 est la raison pour laquelle cette vérification vaut la peine : ce projet a mesuré neuf collisions de ports sur un parc de 27 vaults (v0.77.0), et un bridge voisin acceptera volontiers vos liens puis ouvrira les notes du mauvais vault.

> Le nom dans `?v=` est le **nom du dossier** du vault (le nom qu'Obsidian lui donne), qui n'est pas toujours celui que lui donne la configuration du router — sur ce parc, 4 sur 23 diffèrent. Le générateur émet le nom du dossier ; si vous construisez l'URL à la main, utilisez celui-là.

Le numéro de port lui-même n'est pas un secret : ce n'est pas un identifiant d'authentification, l'écrire dans une configuration n'ouvre et ne lie rien, et il n'est *utile* qu'à un processus déjà présent sur le loopback de la machine Obsidian — qui peut le trouver en balayant quelques centaines de ports en quelques millisecondes. Le même fichier contient déjà la clé bearer de ce vault, qui est bien plus puissante. Le risque décrit ci-dessus concerne la machine du *lecteur*, pas le port.

Une autre conséquence : `build_open_link` *vérifie* normalement un chemin sur le disque local et corrige ou refuse un chemin erroné. Il ne peut pas le faire pour un vault sans disque, son résultat porte donc **`pathVerified: false`** et une phrase `verification`. L'URL est bien formée ; ce n'est pas la preuve que le fichier existe.

### Facultatif — `localPath`, quand les fichiers du vault sont aussi sur cette machine

Une configuration courante : Obsidian tourne dans un conteneur (l'image linuxserver, par exemple), son API Local REST est publiée sur une adresse du réseau local ou WireGuard, et le volume du conteneur est un répertoire situé sur la machine même où tourne le router. Le vault reste **distant** pour le router — chaque note passe par HTTP — mais certaines choses n'ont besoin que d'un disque, et le disque est là. Déclarez-le :

```json
{ "name": "notes", "baseUrl": "http://10.8.0.1:27180", "apiKey": "…", "localPath": "/srv/obsidian/notes" }
```

La valeur doit être un répertoire absolu. Deux façons de la définir :

- **Vérifiée, depuis un terminal (recommandé)**, dans le workspace que vous rattachez :

  ```
  obsidian-mcp-router --attach notes --local-path /srv/obsidian/notes
  ```

  Avant d'écrire quoi que ce soit, la CLI compare le même fichier des deux côtés — `wiki-meta/catalog.md` (ou son ancien nom), à défaut une note à la racine du vault — tel que servi par REST et tel que trouvé dans le répertoire, les deux décodés en UTF-8 comme le router décode les réponses REST. Même texte : le répertoire est enregistré dans `remoteVaults[].localPath`, dans la même écriture verrouillée de la configuration que la liaison. Un texte différent, un fichier présent d'un côté et absent de l'autre, ou un répertoire qui n'existe pas : la commande refuse **sans rien écrire**. Rien à comparer (un vault vide) ou un côté REST illisible : rien n'est enregistré, et la commande dit pourquoi. Une divergence sur un `localPath` déjà présent dans la configuration est signalée de façon bien visible lors d'un nouveau rattachement, jamais réécrite en silence.
- **Déclarée, depuis une conversation** : `register_remote_vault({ …, localPath })` l'enregistre **telle que déclarée**. Le serveur ne lit pas le disque d'un vault, il ne peut donc pas vérifier le répertoire ; son résultat indique `status: "declared"` et nomme la commande `--attach --local-path` qui le vérifie.

**Ce que cela permet.**

- Les hooks de session chargent le `wiki-meta/hot.md` de ce vault depuis le répertoire, comme pour un vault local — et le bloc `CLAUDE.md` qu'écrit `--attach` cesse d'affirmer qu'un hot cache est chargé automatiquement quand ce n'est pas le cas.
- `search_smart` et `get_wiki_context_pack` vérifient la fraîcheur de leur index sur le répertoire au lieu de refuser avec `no-local-disk`.
- `--install-plugins` et `--plugin-health` peuvent atteindre le dossier `.obsidian/` du vault. Sans `localPath`, les deux refusent et le disent.
- `--attach` peut lire les plugins et les conventions sur le disque pour son rapport « Final state » (état final) au lieu d'afficher `unknown`.

**Ce que cela ne permet pas.** Les notes restent lues et écrites **uniquement par REST**. Le serveur expose le répertoire sous le nom `diskPath`, jamais sous `path`, précisément pour qu'aucune de ses branches « lire ou écrire ce vault par son disque » ne puisse se déclencher pour un vault distant : la règle du HTTP seul pour le contenu des notes tient (`tests/no-vault-disk.test.mjs`, qui fige aussi la liste des lecteurs de `diskPath` dans `src/`). Le click-to-open ne lit pas non plus le `data.json` du conteneur — le port qui s'y trouve est celui de l'intérieur du conteneur — donc `insecurePort`, ci-dessus, reste le seul moyen d'obtenir des liens.

**Une chose à savoir sur les hooks de session.** Les hooks ne sont pas le serveur : avec `localPath`, les hooks du journal de session (`session-auto-journal`, `session-reconcile`) traitent le répertoire comme celui d'un vault local et **écrivent** `wiki-meta/journal.md` et les notes de session directement dedans, pas par REST. Sur un vault servi par un conteneur qui tourne sous un autre utilisateur (le PUID de linuxserver), les fichiers créés depuis l'hôte peuvent ne pas être modifiables par Obsidian, et une écriture simultanée des deux côtés n'est pas arbitrée. `--attach --local-path` vérifie qu'une note se LIT de la même façon des deux côtés ; il ne teste pas la possibilité d'écrire. Si c'est votre installation, surveillez les erreurs de permission dans le journal, ou laissez `localPath` de côté et acceptez `unknown` pour les plugins et les conventions dans l'état final.
### Facultatif — `obsidianName`, le nom du vault dans Obsidian

Quand un fournisseur de liens de lecture est configuré (`OBSIDIAN_ROUTER_VIEW_AGENT_URL`), chaque `GET /view` envoyé par le router porte deux *indices de vault* (vault hints) facultatifs, définis par le contrat du fournisseur ([`view-agent/docs/CONTRACT.md`](../view-agent/docs/CONTRACT.fr.md), section « Indices sur le vault ») :

| Paramètre | Valeur |
|---|---|
| `rest` | L'origine de `baseUrl`, reconstruite à partir de son schéma, de son hôte et de son port seulement — ainsi aucun `user:pass@`, chemin, requête ou fragment ne peut suivre, et la clé d'API et `extraHeaders` ne sont jamais lus pour la construire. Une `baseUrl` sans port envoie explicitement le port par défaut de son schéma. Seuls `http` et `https` sont envoyés. |
| `obsidian_name` | Le nom qu'attend `obsidian://open?vault=`. Vault local : le nom du dossier. Vault distant : le champ `obsidianName` ci-dessous, ou rien. |

Ils permettent à un fournisseur tel que `view-agent-direct` de servir un vault que personne ne lui a déclaré : un conteneur sur sa propre machine, ou un Obsidian de bureau sur un pair WireGuard. Un fournisseur qui ne les connaît pas les ignore.

Le nom d'un vault distant ne peut pas être déduit de sa `baseUrl`, et il diffère souvent du nom que le router lui donne. Déclarez-le :

```json
{ "name": "router", "baseUrl": "http://10.8.0.10:27163", "apiKey": "…", "obsidianName": "My Notes et bridge" }
```

Il doit être exactement le nom du dossier du vault tel qu'Obsidian l'affiche : une chaîne non vide d'au plus 255 caractères (unités de code UTF-16), sans caractère de contrôle, sans `/` ni `\`, sans espace au début ni à la fin et sans demi-codet (surrogate) isolé (le view agent refuse un nom avec des espaces autour, et recevrait U+FFFD à la place d'un demi-codet seul). `null` compte comme absent. Toute autre valeur invalide est écartée avec un avertissement sur stderr et le vault se charge quand même. C'est un nom d'affichage, pas un secret : il voyage dans l'URL de la requête. Le même champ est accepté dans une variable `VAULT_*`.

## Liens de lecture pour un vault distant — brancher le view agent

Un vault distant n'a pas de lien click-to-open sauf s'il déclare `insecurePort` (voir plus haut) : ce lien est `http://127.0.0.1:<port>/open/…` et ne fonctionne que pour un lecteur assis devant la machine qui fait tourner l'Obsidian du vault. Pour tous les autres, le lien de lecture vient d'un **view agent** — celui de référence, `view-agent-direct`, tourne à côté des conteneurs Obsidian et répond à `GET /view?vault=<name>&note=<path>` par un lien signé qui ouvre l'interface graphique en direct du vault sur la note.

L'instance du router doit savoir où se trouve l'agent. Sans `OBSIDIAN_ROUTER_VIEW_AGENT_URL`, `get_view_link` est masqué de la liste des outils et aucune écriture ne porte de `viewLink`. Depuis le 2026-10-11, cet état n'est plus silencieux :

- `build_open_link` sur un vault distant renvoie `linkHint`, qui dit pourquoi le lien local est nul et, sans agent, où en configurer un. Avec un agent, le mode simple va chercher lui-même le lien de lecture (`viewLink`, `viewLinkKind: "agent"`), pages `wiki-meta/` comprises ; le mode par lot ne le fait pas (l'agent pilote l'unique interface graphique du vault, donc N liens afficheraient tous la dernière note) et dit d'appeler `get_view_link` note par note.
- Les résultats de lecture et d'écriture d'un vault distant (`get_file`, `get_frontmatter`, `write_file`, `append_to_file`, `patch_file`, `set_frontmatter`, `merge_frontmatter`, `move_file`) portent `clickToOpenUrl: null` et un court `linkHint` quand aucun lien n'est revenu.
- `list_vaults` avec `detail: "full"` rapporte `viewAgent` (configuré ou non, son origine, la **source** du jeton — jamais sa valeur —, le `/health` de l'agent, interrogé sans le jeton) et, pour chaque vault, `readLink` (`available`, `clickToOpen`, `viewLink`, `agentListsVault`, `hint`). Le diagnostic `meta-status` signale la présence de vaults distants sans agent configuré.

### Configuration — trois variables, toutes de l'hôte MCP

| Variable | Valeur |
|---|---|
| `OBSIDIAN_ROUTER_VIEW_AGENT_URL` | L'adresse de l'agent telle que cette machine l'atteint, par exemple `http://10.8.0.1:27200` via WireGuard. |
| `OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE` | **Préférée.** Chemin absolu d'un fichier contenant le jeton de l'agent (`~/` est développé). Relu à chaque requête, de sorte qu'un jeton renouvelé est pris en compte sans redémarrage. L'emporte sur la variable en ligne quand les deux sont définies. |
| `OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN` | Le même jeton en ligne. Évitez-la dans les réglages de Claude Code : chaque processus que démarre Claude Code — chaque commande shell comprise — hérite de cet environnement. |

Elles appartiennent à l'environnement avec lequel le serveur MCP **démarre** : le `env` de sa déclaration de serveur, ou — pour le plugin Claude Code, dont le `.mcp.json` ne transmet aucune variable et laisse le serveur hériter de l'environnement de Claude Code — le bloc `env` des réglages utilisateur de Claude Code (`~/.claude/settings.json`). **Jamais un `.env` de workspace** : il refuse les trois, comme toute adresse de service et tout identifiant (un dépôt cloné ne doit pas pouvoir diriger le router vers un autre agent ni lui donner un autre jeton).

### Exemple — Claude Code sur un PC qui atteint le serveur via WireGuard

1. Depuis le PC, vérifiez que l'agent répond (aucun jeton nécessaire) : `curl http://10.8.0.1:27200/health` → `{"ok": true, "vaults": [...]}`. `/view` sans le jeton répond `401` — c'est attendu.
2. Copiez le jeton depuis la machine de l'agent (`/opt/view-agent-direct/view-agent.token` sur le déploiement de référence) dans un fichier que vous seul pouvez lire sur le PC, par exemple `~/.claude/obsidian-mcp-router/view-agent.token`, à côté du `config.json` du router.
3. Ajoutez à `~/.claude/settings.json` (sous Windows, `%USERPROFILE%\.claude\settings.json` ; utilisez des barres obliques ou des barres obliques inverses doublées dans le JSON) :

   ```json
   {
     "env": {
       "OBSIDIAN_ROUTER_VIEW_AGENT_URL": "http://10.8.0.1:27200",
       "OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE": "~/.claude/obsidian-mcp-router/view-agent.token"
     }
   }
   ```

4. Démarrez une nouvelle session (ou rechargez le plugin) : la liste des outils est calculée au démarrage du serveur, `get_view_link` n'apparaît donc que dans une session dont le router a démarré avec la variable. `list_vaults({ "detail": "full" })` affiche alors `viewAgent.health: "ok"` et `readLink.available: true` sur les vaults distants.

## `find_twin_pages` sur un vault distant (v0.82.0)

`find_twin_pages` compare chaque page à toutes les autres par cosinus, à l'aide des vecteurs que Smart Connections conserve dans `<vault>/.smart-env/multi/`. C'est un **répertoire commençant par un point que Local REST API ne sert pas** — et ce n'est pas un oubli : mesuré sur un vrai vault, le `vault.getFiles()` d'Obsidian lui-même renvoie zéro entrée sous `.smart-env`, donc rien dans l'API de base ne peut le voir.

Le bridge, lui, le peut, parce que c'est un plugin et qu'il dispose de `vault.adapter`. Il sert ces enregistrements à :

```
GET /smart-env/sources     (authentifié par Bearer, comme la lecture d'une note)
```

ainsi l'outil fonctionne désormais sur un vault en réseau. **Il faut obsidian-mcp-router-bridge 0.9.0+ sur la machine qui fait tourner ce vault** ; face à une version plus ancienne, l'outil répond `available: false, reason: "bridge-route-absent"` et vous dit de mettre à jour.

Ce que la route envoie, ce sont les lignes d'enregistrement de notes entières du magasin de vecteurs et rien d'autre — le bridge n'analyse pas un enregistrement et ne regarde aucun vecteur, de sorte que le router reste la seule définition de ce que le magasin veut dire. Les deux chemins exécutent ensuite la *même* comparaison. Mesuré sur le propre vault de ce projet, le disque et le distant renvoient des paires identiques, un seuil calculé identique (0,9325587591708842) et des nombres d'exclusions identiques.

Le coût est réel et mérite d'être connu avant de pointer l'outil sur un vault à travers une liaison lente :

| | ce vault |
|---|---|
| magasin sur disque | 166 Mo |
| envoyé (enregistrements de notes entières seulement) | 22,3 Mo |
| **sur le réseau, compressé en gzip** | **4,3 Mo** |
| durée totale, loopback | 3,5 s (contre 0,6 s sur disque) |

La compression est négociée automatiquement et le client HTTP du router la décompresse de façon transparente — il n'y a rien à configurer. Si le magasin est plus gros que ce que le bridge envoie en une seule réponse, l'outil répond `store-truncated` au lieu de comparer un début de votre vault et d'appeler le résultat « aucun doublon ».

## Étape 3 — production

Si le vault est accessible depuis l'extérieur de votre réseau local (par l'Internet public, ou même par un Wi-Fi non fiable), ne comptez pas sur le seul certificat auto-signé du plugin et le jeton Bearer. Placez-le derrière un reverse proxy avec :

- **Un vrai TLS** (Caddy ou Nginx avec Let's Encrypt).
- **Du mTLS** ou une couche supplémentaire (oauth2-proxy, Cloudflare Access, Tailscale Funnel).

Puis, dans la configuration du router, mettez `tlsInsecure: false` et l'URL publique dans `baseUrl`. Le jeton Bearer du plugin joue le rôle de second facteur derrière le proxy.

## Étape 4 — WireGuard ou Tailscale (recommandé pour un usage personnel)

Les deux reposent sur la même idée — un réseau maillé authentifié, de sorte que le certificat auto-signé du plugin suffit et qu'il n'y a pas tout l'attirail d'un reverse proxy à faire tourner. Les deux sont ici des moyens de transport **de premier rang** ; **aucun n'est nécessaire pour utiliser l'autre**. Choisissez WireGuard quand vous gérez déjà votre propre réseau maillé (le `10.8.0.0/24` de ce projet en est un), ou Tailscale quand vous préférez ne pas gérer les clés vous-même.

**WireGuard.** Chaque machine du réseau maillé atteint toutes les autres par son adresse IP WireGuard — sans redirection de port, sans DNS public. Dans la configuration du router, mettez cette IP comme hôte de `baseUrl` (`https://10.8.0.5:27125`) et gardez `tlsInsecure: true` (le réseau maillé lui-même est la frontière d'authentification ; le certificat auto-signé du plugin n'a qu'à arrêter une écoute passive, ce que WireGuard fait déjà une couche plus bas). `hostPassesTransportGuard` (`src/helpers/remote-config.mjs`) reconnaît déjà que `10.8.0.0/24` et le loopback satisfont `OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK` sans configuration supplémentaire — un hôte hors de ce réseau maillé (et qui n'est pas en loopback) est signalé, pas accepté en silence.

**Tailscale.**

1. Installez Tailscale sur chaque machine qui fait tourner un vault Obsidian et sur vos clients.
2. Dans le plugin, écoutez sur `0.0.0.0` (ou précisément sur l'IP Tailscale).
3. Atteignez le vault à `https://<machine>.tailnet.local:27125` — Tailscale gère l'authentification et le chiffrement de façon transparente.
4. Dans la configuration du router, utilisez ce nom d'hôte et gardez `tlsInsecure: true` (le certificat auto-signé du plugin convient à l'intérieur de Tailscale, parce que le réseau lui-même est authentifié).

Dans les deux cas, on évite l'attirail du reverse proxy, et cela fonctionne sur mobile, ordinateur et NAS. Un nom de domaine devant un vrai certificat TLS reconnu publiquement (étape 3, ci-dessus) est la troisième option, tout aussi valable — c'est celle qu'il vous faut quand le lecteur utilise un appareil que vous ne pouvez pas inscrire dans votre propre réseau maillé (le compte personnel d'un membre de la famille, une machine que vous n'administrez pas).

## Écritures concurrentes — `ifMatch` sur un vault partagé

Ouvrir un vault à plusieurs machines a une conséquence courante : le vault devient accessible depuis **plusieurs workspaces**, et pas seulement à plusieurs personnes assises devant un clavier — une base de connaissances dans laquelle deux projets écrivent est exactement la configuration que les cas d'usage de ce document (NAS, bureau ↔ maison, plusieurs appareils) encouragent. Le `ifMatch` de `write_file` (un `contentSha256` issu de `get_file`, vérifié comme une comparaison-échange atomique) est le moyen pour deux auteurs d'une même note d'éviter de s'écraser en silence — sans lui, la seconde écriture l'emporte tout simplement et la première disparaît, sans erreur et sans autre trace que `wiki-meta/journal.md`.

**Le scénario concret.** Deux membres d'une famille ont tous les deux ce vault enregistré — une session sur un ordinateur de bureau, l'autre sur une autre machine, les deux atteignant la même entrée `remoteVaults` via WireGuard. Aucun ne sait que l'autre est en train de modifier. Si les deux sessions appellent `write_file` sur la même page à quelques secondes d'intervalle, la requête que l'API REST du vault traite en second écrase purement et simplement la première, sauf si ce second appel a passé un `ifMatch` issu d'un `get_file` fait avant sa propre modification — auquel cas il reçoit un conflit 409 au lieu d'une perte silencieuse, et peut relire puis réessayer.

**Ce qui tient aujourd'hui — et ce n'est plus un conseil.** Sur un vault que le registre de liaisons de ce router voit rattaché à **plusieurs workspaces**, une écriture sans précondition est **refusée**, et pas seulement déconseillée. L'exigence est calculée, jamais déclarée : il n'y a aucun interrupteur à régler et rien à tenir à jour, parce que le registre sait déjà quels workspaces nomment quel vault. Un vault déclaré par un seul workspace n'est pas concerné — il écrit exactement comme avant, `ifMatch` facultatif — avec une exception assumée : si le router ne peut pas lire sa propre configuration à ce moment-là, il répond « inconnu » et refuse comme pour un vault partagé au lieu de supposer « personne ».

Cinq détails à connaître avant de rencontrer le refus :

- **Ce qui satisfait l'exigence.** `ifMatch` (le `contentSha256` renvoyé par un `get_file` — `get_frontmatter` n'en renvoie aucun) sur `write_file`, `append_to_file`, `patch_file`, `set_frontmatter`, `merge_frontmatter`, `move_file` et `delete_file` ; `ifNew: true` sur `write_file` quand vous créez une note qui ne doit pas encore exister — une comparaison-échange contre l'absence, vérifiée par le router avec une lecture juste avant le PUT, et la raison pour laquelle créer des pages sur un vault partagé reste possible. Un `write_bundle` en a besoin d'une **par étape** (`ifMatch`, ou `ifNew: true` sur une étape d'écriture — les deux vérifiées avant sa première écriture, de sorte qu'un bundle périmé est refusé en bloc), ou de l'`approvedPlanSha256` renvoyé par un appel `preview: true`, qui fige chaque cible. `delete_file` accepte de même le sceau de son aperçu à la place de `ifMatch`. `execute_template` avec `createFile: true` ne fait que créer, au niveau du bridge (un `targetPath` existant est refusé avec un 409 avant le rendu), il passe donc tel quel. `download_page_assets` passe avec `createOnly: true` : chaque fichier est alors écrit en création seule, un nom existant bascule sur le nom fondé sur l'empreinte du contenu, et un fichier déjà présent est signalé au lieu d'être écrasé. Une **exécution de récupération** de `write_bundle` passe avec `expect: { "<path>": "<currentSha256>" | null }` pour chaque chemin qu'elle va restaurer, recopié depuis la liste `recover: true`.
- **Plusieurs modifications à la suite ne demandent qu'une lecture.** `write_file` renvoie le nouveau `contentSha256` de la note, à passer comme `ifMatch` suivant ; les quatre écritures chirurgicales aussi quand elles en portaient un. `patch_file`, `append_to_file`, `set_frontmatter` et `merge_frontmatter` ne le renvoient que lorsque la note est, de façon prouvée, le texte que vous aviez désigné plus votre propre modification ; sinon ils renvoient `contentSha256Unavailable` avec la raison, de sorte qu'une empreinte ne couvre jamais la modification d'un autre auteur. Le reste du résultat dit ce qui a été écrit ; un nouveau `get_file` est l'étape suivante.
- **Un fichier qui n'existe pas encore.** `append_to_file` et `patch_file` ne peuvent pas être protégés par `ifMatch` sur un fichier absent (il n'y avait rien à lire) ; créez-le d'abord avec `write_file` + `ifNew: true`, puis ajoutez ou modifiez.
- **`openVaults` compte comme partagé par hypothèse.** Un tel vault est accessible depuis tous les workspaces sans être déclaré par aucun, le comptage ne peut donc pas le voir et son lectorat est impossible à connaître. Il exige toujours une précondition — que le nom figure dans le fichier de configuration ou dans le registre chargé par cette session.
- **Où regarder avant d'écrire.** `list_vaults` rapporte `writesRequireIfMatch` et `sharingReason` pour chaque vault (`multi-workspace`, `open-vault` ou `registry-unreadable`), une session peut donc le savoir à l'avance au lieu de le découvrir par un refus.

Les outils qui régénèrent un produit dérivé à partir du contenu même du vault (`build_wiki_graph`, `build_search_index`, `refresh_okf_projections`) sont exemptés : il n'y a pas de « contenu que j'ai lu » à figer, et deux sessions en concurrence produisent le même fichier à partir de la même source. `record_source` est exempté parce qu'il fait déjà sa propre comparaison-échange sur le registre partagé. `provision_vault` et `register_remote_vault` ne visent aucune note d'un vault existant.

**La limite honnête, énoncée avec le mécanisme au lieu d'être laissée implicite.** Ces vérifications protègent les écritures qui passent par le router **les unes des autres**. Une modification déjà enregistrée dans l'éditeur d'Obsidian sur la machine hôte EST détectée — son empreinte diffère de ce que vous avez lu ; un enregistrement qui arrive après la vérification ne l'est pas, et une réplique Obsidian Sync / LiveSync ne passe jamais par l'API REST qu'appelle ce router. Et seul `write_file` + `ifMatch` (directement, ou comme étape d'écriture d'un `write_bundle`), face à un bridge qui sert `/vault-cas/`, est une vraie comparaison-échange atomique ; toutes les autres vérifications — le repli GET puis comparaison sur un bridge plus ancien, les contrôles derrière `ifNew`, `approvedPlanSha256`, `expect`, et les protections par fichier des autres outils — s'exécutent juste avant l'écriture, ce qui réduit la fenêtre à un aller-retour sans la fermer. Deux limites plus étroites, pour la même raison : la précondition de `move_file` protège la **source**, donc avec `overwrite: true` la destination peut encore être remplacée (le défaut, `overwrite: false`, refuse purement et simplement une destination existante) ; et les écritures de maintenance du router lui-même — la ligne d'audit, la réparation au premier contact, le rafraîchissement des projections — ne portent aucune précondition, puisqu'il s'agit de régénérations et non de modifications.

## Accessibilité — un vault enregistré n'est pas automatiquement un vault adressable

Enregistrer un vault distant le rend *disponible* ; savoir si une session donnée
peut l'adresser est une question distincte, à laquelle vous pouvez désormais
répondre workspace par workspace. Avec `"vaultReach": "declared"` dans
`config.json`, un vault ne répond à une session que si la liaison de ce workspace
le nomme (comme `vault` ou dans `also`), ou s'il figure dans **`openVaults`** — la
liste d'exceptions pour un vault qui doit rester accessible de partout, y compris
depuis le chat Desktop, qui n'a aucun workspace. L'interrupteur est désactivé par
défaut : une installation qui ne le définit pas se comporte exactement comme
avant.

Cela compte davantage pour les vaults distants que pour les locaux. Un vault
distant est souvent le vault partagé — le NAS, la base de connaissances
familiale, le vault qu'atteignent deux machines — et « toute session peut
adresser tout vault enregistré » est précisément le comportement par défaut qui
laisse un projet y écrire par accident. Notez l'interaction avec la section
précédente : un vault présent dans `openVaults` est traité comme **partagé par
hypothèse**, ses écritures exigent donc toujours une précondition.

**`openVaults` donne accès, jamais un vault par défaut (v0.126.0).** Une session
non rattachée — le chat Desktop, un répertoire personnel, tout dossier que
personne n'a rattaché — n'atteint les `openVaults` **que lorsqu'un appel en
nomme un**. Elle n'a pas de vault par défaut : `list_vaults` rapporte
`defaultVault: null` (`defaultVaultSource.origin: "unset"`), et un appel qui omet
`vault` est refusé avec la liste des vaults qu'il peut nommer et un renvoi vers
`confirm_workspace_binding`. Avant la v0.126.0, le router se repliait sur le
`defaultVault` de `config.json`, puis sur le premier vault qui répondait — un
vault distant pouvait donc devenir le vault par défaut d'une session non
rattachée sans que personne ne l'ait choisi. Un router qui n'appartient à aucun
workspace et doit avoir un vault par défaut (MCPHub, un conteneur) le nomme dans
l'environnement de son hôte avec `OBSIDIAN_ROUTER_DEFAULT_VAULT` ;
`scripts/gen-remote-config.mjs --default-vault` vérifie désormais le nom et vous
rappelle de faire exactement cela au lieu d'écrire une clé `defaultVault` que
personne ne lit.

Les vaults *secondaires* d'un workspace (`also`) sont en lecture seule par
défaut, selon trois paliers — `locked` (refus pur et simple), `soft` (une
écriture doit porter `confirmSecondaryWrite: true`, que Claude ne peut mettre
qu'après votre oui) et `writable`. Enregistrez-en un avec
`set_secondary_vault_mode({ vault, mode })`, ou lancez l'assistant
`/bind-workspace`, qui pose la question pour chaque secondaire. Le palier est
enregistré par workspace, le même vault distant peut donc être strict dans un
projet et en lecture-écriture dans un autre.

## Considérations sur la latence

`list_vaults` rapporte `latencyMs` pour chaque vault. Servez-vous-en pour repérer les liaisons qui se comportent mal. Valeurs typiques :

| Chemin | Latence attendue |
|---|---|
| localhost | 1–5 ms |
| Réseau local (Wi-Fi 5) | 10–30 ms |
| Tailscale en réseau local | 15–50 ms |
| Tailscale à distance (relais) | 80–200 ms |
| Internet direct (VPS) | 30–100 ms |

Si un vault distant dépasse régulièrement 500 ms, portez son `timeoutMs` à 10–15 s, ou vérifiez qu'Obsidian ne fait pas quelque chose de coûteux à chaque requête (par exemple une réindexation).
