# Obsidian à distance, Claude à distance : l'installation derrière `view-agent-direct`

🇬🇧 [Read this page in English](remote-obsidian-setup.md)

Cliquer sur un lien de note dans une conversation avec Claude et arriver dans Obsidian **sur cette note** est
banal quand Claude, Obsidian et votre navigateur sont sur la même machine. Ce guide décrit l'installation moins
courante pour laquelle `view-agent-direct` a été écrit :

- **Obsidian tourne sur un serveur**, un conteneur par vault, et vous l'utilisez **dans un navigateur** (bureau
  diffusé sur le web, par exemple l'image `linuxserver/obsidian`, basée sur Selkies) ;
- **Claude tourne sur une autre machine** (une VM, un poste de travail) que vous joignez en **SSH** ou par une
  session distante, et il écrit dans les vaults via [obsidian-mcp-router](https://github.com/tboome33/obsidian-mcp-router) ;
- un **réseau privé** (WireGuard ou un autre VPN) relie votre PC, la machine de Claude et le serveur.

Toutes les adresses et tous les noms ci-dessous sont des exemples (`192.0.2.0/24` est réservé à la documentation).

## 1. Le schéma d'ensemble

```
 PC du lecteur 192.0.2.20                   machine de Claude 192.0.2.30
 ┌───────────────────────────┐   SSH /      ┌──────────────────────────────┐
 │ chat (terminal/appli)     │ ───────────▶ │ Claude Code + obsidian-mcp-   │
 │ navigateur                │   session    │ router (MCP)                  │
 └───────────┬───────────────┘   distante   └──────────────┬───────────────┘
             │ réseau privé (WireGuard)                     │ REST (écrire les notes)
             │                                              │ GET /view  (créer un lien)
             ▼                                              ▼
 serveur des vaults 192.0.2.1 ───────────────────────────────────────────────
   view-agent-direct :27200            conteneur obsidian-alice
     /view  ← router                     GUI Selkies  :3001 (HTTPS)  → publié 192.0.2.1:3001
     /go    ← navigateur du lecteur      Local REST API + bridge :27123 → publié 192.0.2.1:27180
```

Ce qui se passe au clic :

1. Claude écrit une note ; le router appelle `GET /view?vault=alice&note=…` sur l'agent et place dans sa réponse
   le lien `/go` **signé** qu'il a reçu (`viewLink`).
2. Vous cliquez **sur votre PC** : c'est votre navigateur, et non la machine de Claude, qui suit
   `http://192.0.2.1:27200/go?…`.
3. L'agent vérifie la signature, demande au `/ping` du bridge son préfixe click-to-open, lance
   `docker exec obsidian-alice curl http://127.0.0.1:27123/mcp-router-bridge/open/<note>` (`/open/<note>`
   pour un bridge antérieur à 0.10.0 — la route ne répond qu'à **sa propre boucle locale**), puis répond `302` vers la GUI du vault.
4. Votre navigateur affiche l'Obsidian diffusé, déjà sur la note.

## 2. Pourquoi les réponses habituelles ne marchent pas ici

| Réponse habituelle | Pourquoi elle échoue dans cette installation |
|---|---|
| Un lien `obsidian://open?…` | Il ouvre l'Obsidian **installé sur la machine où vous cliquez**. Ici, Obsidian n'est pas sur votre PC : il est sur le serveur. |
| Appeler la route `/open` du bridge depuis l'extérieur | La route est **réservée à la boucle locale par conception**. Même depuis le serveur, un port publié par Docker présente l'adresse du pont Docker, pas la boucle locale : `403 loopback only`. N'assouplissez pas cette garde. |
| Un tunnel (quick tunnel Cloudflare, l'autre fournisseur de ce dépôt) | Il fonctionne, mais ajoute pour rien un nom d'hôte public et une pièce mobile quand un réseau privé atteint déjà la GUI. |

`view-agent-direct` est la petite pièce qui transforme « le router connaît le vault » en « le navigateur du
lecteur arrive sur la note », sans rien assouplir.

## 3. Un Obsidian par vault, dans un conteneur

Un service Compose minimal par vault (adaptez-le au README de l'image ; épinglez une version plutôt que `latest`) :

```yaml
services:
  obsidian-alice:
    container_name: obsidian-alice # nom fixe : l'agent et `docker exec` s'en servent
    image: lscr.io/linuxserver/obsidian:<version-épinglée>
    shm_size: "1gb"
    environment:
      - PUID=1000
      - PGID=1000
      - TZ=Etc/UTC
      - CUSTOM_USER=alice          # l'identifiant propre de la GUI : gardez-le
      - PASSWORD=<depuis un fichier de secret, jamais dans git>
    volumes:
      - ./config-alice:/config     # réglages d'Obsidian, plugins
      - /srv/vaults/alice:/vaults/alice
    ports:
      - "192.0.2.1:3001:3001"      # GUI (HTTPS), sur l'adresse PRIVÉE seulement
      - "192.0.2.1:27180:27123"    # Local REST API (HTTP), adresse privée seulement
    restart: unless-stopped
```

Dans cet Obsidian, ouvrez le vault et installez :

- **Local REST API** — activez son serveur HTTP non chiffré (port `27123` par défaut) et conservez sa clé d'API ;
  le router s'en sert pour lire et écrire les notes.
- **obsidian-mcp-router-bridge** — il fournit la route `/open` qui fait naviguer Obsidian (boucle locale seulement).

Vérifications et pièges, appris à la dure :

- **Ne publiez que sur l'adresse privée** (`192.0.2.1:…`), jamais sur `0.0.0.0` sur un hôte public. Si vous
  filtrez aussi avec la chaîne `DOCKER-USER` d'iptables, rappelez-vous qu'elle s'exécute **après** le DNAT de
  Docker : visez le port **du conteneur** (`3001`, `27123`), pas le port publié.
- **Texte flou** avec un CRF bas : le navigateur envoie une résolution réduite. Activez le redimensionnement et le
  HiDPI dans Selkies (`SELKIES_ENABLE_RESIZE=true`, sans mise à l'échelle CSS) et réglez le vrai DPI.
- **Écran noir ou figé** sur les anciennes générations de Selkies : jamais JPEG avec « Turbo ».
- **La couleur complète 4:4:4** implique un décodage logiciel dans le navigateur : plus lourd pour le PC du lecteur.
- **Un tag `latest` ne se met jamais à jour tout seul** : vérifiez la version en service avant de régler, faites les
  mises à jour volontairement, et effacez les données du site dans le navigateur après un changement de génération
  de Selkies (les réglages sont mémorisés).
- **Les conteneurs annexes qui partagent le réseau du conteneur** (`network_mode: service:obsidian-alice`)
  perdent leur réseau, sans rien signaler, quand le conteneur principal est recréé : recréez-les aussi.
- Lancez `bash deploy/preflight-direct.sh 27180` sur le serveur (le port REST tel qu'il est **publié** sur
  l'hôte) : il trouve le conteneur, son port REST à l'intérieur du conteneur et les valeurs à mettre dans la
  configuration de l'agent.

## 4. Installer `view-agent-direct` sur le serveur des vaults

Suivez [README → Fournisseur direct](../README.fr.md#fournisseur-direct-sans-tunnel). En bref :

- `bind` = l'adresse **privée** du serveur (`192.0.2.1`), `self_url` = la façon dont **votre PC** joint l'agent
  (`http://192.0.2.1:27200`) : c'est le navigateur du lecteur qui suit `/go`, donc un agent lié à la boucle
  locale casse tous les clics.
- Deux secrets : `view-agent.token` (seul le router peut fabriquer des liens) et `link.secret` (signe les liens `/go`).
- Soit vous déclarez chaque vault dans `vaults` (`open_mode: docker-exec`, `container`, `open_port`, `public_url`),
  soit vous laissez la **détection** classer les vaults que le router lui signale par des indices (`detect`, voir
  le README) : le seul conteneur en marche qui publie le port REST du vault sur cet hôte → `docker-exec` +
  redirection vers la GUI. Un vault déclaré l'emporte toujours sur la détection.
- L'agent lance `docker exec` : son utilisateur est dans le groupe `docker`, ce qui **équivaut à root**. Gardez
  l'agent sur le réseau privé et son port filtré par le pare-feu, ouvert à vos PC et à la machine de Claude.

## 5. Brancher le router sur l'agent (machine de Claude)

Dans l'environnement du serveur MCP (pour Claude Code : le bloc `env` de `~/.claude/settings.json`) :

```
OBSIDIAN_ROUTER_VIEW_AGENT_URL=http://192.0.2.1:27200
OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN=<contenu de view-agent.token>
```

Redémarrez la session Claude : le router les lit au démarrage. Dès lors, chaque écriture de note dans un vault
distant renvoie un `viewLink`, et `get_view_link` en donne un à la demande.

## 6. Travailler en SSH ou en session distante

- Le lien s'affiche dans **votre** interface de chat, et c'est **votre** navigateur qui le suit : votre PC doit
  joindre l'agent par le réseau privé. La machine de Claude n'a besoin que de joindre `/view`.
- Un lien est signé, stable et sans identifiants : il peut rester dans l'historique de la conversation. Quiconque
  peut joindre l'agent et détient le lien peut faire naviguer l'Obsidian de ce vault (la GUI demande toujours son
  propre identifiant).
- Un jeton collé dans une conversation est exposé : changez-le.
- Ce que garantit un lien détecté : au moment du clic, l'agent revérifie que le même nom de conteneur, avec les
  mêmes montages (ce que Docker monte et où), répond sur ce port — avant de naviguer, puis de nouveau juste avant
  la redirection — et refuse (`409`) sinon. Un vault détecté (conteneur ou bureau) n'est jamais donné autrement que
  par un tel lien vérifié, même sans note. Un clic attend au plus environ 18 s dans le pire cas (deux
  vérifications Docker de 5 s chacune autour de la navigation), normalement bien moins d'une seconde. Cela ne
  prouve pas le contenu du vault, et un conteneur remplacé entre cette dernière vérification et le moment où votre
  navigateur charge la GUI ne peut pas être détecté : gardez l'identifiant propre de la GUI.

## 7. Le cas du bureau, en parallèle

Un vault ouvert dans l'Obsidian **de bureau** de votre PC (et non dans un conteneur) est l'installation
habituelle : le lien doit ouvrir **votre** Obsidian. `view-agent-direct` le gère avec
`open_mode: "obsidian-uri"` (ou par détection, avec `detect.desktop_hosts` et l'indice `obsidian_name` du
router) : `/go` vérifie la signature et le chemin, puis répond
`302 obsidian://open?vault=<nom>&file=<note>`. Utile seulement depuis le PC où tourne cet Obsidian ;
l'ancre de titre n'est pas transmise.

## 8. Dépannage

| Symptôme | Cause probable |
|---|---|
| `400 unknown vault` sur `/view` | Vault non déclaré, et la détection n'a pas pu le classer (pas d'indice, hôte ni local ni de bureau). L'erreur dit pourquoi. |
| `400 … indeterminate` sur `/view` | Le router désigne le serveur par un NOM d'hôte alors qu'un conteneur publie le port sur une adresse précise : l'agent ne peut pas savoir laquelle le nom désigne. Mettez une IP dans le `baseUrl` du vault côté router. |
| `409` au clic | Ce que Docker montre derrière le lien a changé depuis sa création : un autre conteneur sur ce port, d'autres dossiers montés (ou les mêmes permutés) sous le même nom de conteneur, ou le vault est désormais déclaré dans la configuration. Le lien refuse d'ouvrir autre chose ; demandez un nouveau lien. Le contrôle porte sur ce qui est monté et où, pas sur le contenu du vault. |
| Page `502` « could not be navigated (bridge HTTP 403) » | Le bridge a refusé l'appel : il venait d'ailleurs que de la boucle locale du conteneur. Vérifiez `open_mode`, `container`, `open_port` (le port REST **à l'intérieur** du conteneur). |
| Page `502` « bridge HTTP 404 » | Le bridge fonctionne, mais la note est introuvable dans le vault qu'Obsidian a ouvert (déplacée, renommée, ou un autre vault est ouvert). La page renvoie vers la GUI pour un vault déclaré seulement. |
| Page `502` « bridge HTTP 401 » | La route click-to-open n'est pas enregistrée : plugin bridge absent ou désactivé, bridge < 0.2.0, Local REST API < 4.0.0, ou Local REST API 5.4.0 avec un bridge < 0.10.0 (la 5.4.0 réserve `/open/`) — ou Obsidian a besoin d'être rechargé. |
| Page `502` avec une erreur de connexion | Le serveur HTTP de Local REST API est coupé, ou `open_port` est faux. La note n'est pas ouverte ; la page renvoie vers la GUI pour un vault déclaré seulement. |
| Le clic reste sans réponse | Votre PC n'arrive pas à joindre l'agent : réseau privé coupé, `bind`/`self_url` sur la boucle locale, pare-feu. |
| `obsidian://` ne fait rien | Clic depuis une machine qui n'a pas cet Obsidian de bureau, ou nom du vault dans Obsidian différent d'`obsidian_vault`. |
