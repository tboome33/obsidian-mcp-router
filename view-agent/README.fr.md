# view-agent — le fournisseur de liens de lecture d'obsidian-mcp-router

🇬🇧 [Read this page in English](README.md)

> **Vit dans le dépôt du router depuis obsidian-mcp-router v0.104.0**, sous `view-agent/`
> (importé avec son historique depuis l'ancien dépôt autonome
> `tboome33/obsidian-mcp-router-view-agent`). Il ne fait **pas** partie de ce qu'exécute le plugin
> Claude Code : c'est un service séparé, déployé sur l'hôte où tournent les GUI d'Obsidian.
>
> **Implémentation de référence** du [contrat du fournisseur `/view`](docs/CONTRACT.fr.md) pour [obsidian-mcp-router](https://github.com/tboome33/obsidian-mcp-router) — elle fabrique des **liens navigateur éphémères en un clic** vers la GUI Obsidian en direct d'un vault, positionnée sur une note précise, identifiants intégrés dans l'URL.

```
Claude (tout client MCP)
   │  écrit une note / demande à en voir une
   ▼
obsidian-mcp-router            OBSIDIAN_ROUTER_VIEW_AGENT_URL → cet agent
   │  GET /view?vault=alice&note=Notes/hello.md   (+ X-View-Token)
   ▼
view-agent (ce dépôt, sur l'hôte où vivent les GUI)
   │  1. réutilise ou démarre un quick tunnel cloudflared vers la GUI de ce vault
   │  2. fait naviguer l'Obsidian de la GUI sur la note  (click-to-open du bridge, préfixe lu dans son /ping)
   │  3. répond {"url": "https://user:pass@<aléatoire>.trycloudflare.com/"}
   ▼
l'utilisateur clique → la GUI en direct s'ouvre SUR la note, rien à saisir
   (le tunnel se ferme seul après la fenêtre d'inactivité — jamais exposé en permanence)
```

## Pourquoi il existe

obsidian-mcp-router (≥ 0.28.0) peut remettre à l'utilisateur un **lien de lecture** chaque fois que l'IA écrit ou ouvre une note dans un vault distant : explicitement via l'outil `get_view_link`, automatiquement sous forme de champ `viewLink` dans le résultat de chaque écriture de note (≥ 0.29.0), et depuis `open_in_obsidian` sur les vaults distants (≥ 0.30.0). Le router ne sait pas *comment* ces liens sont fabriqués — il parle seulement le petit contrat HTTP de [docs/CONTRACT.fr.md](docs/CONTRACT.fr.md). **Ce dépôt est un des fournisseurs de ce contrat** : il suppose que les GUI Obsidian de vos vaults tournent dans des conteneurs diffusés sur le web (par exemple [`linuxserver/obsidian`](https://github.com/linuxserver/docker-obsidian), Selkies) sur le même hôte, et il les expose à la demande par des [quick tunnels Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).

Vous pouvez plutôt écrire votre propre fournisseur (autre technique de tunnel, véritable application web avec des liens magiques signés, …) — tant qu'il respecte le contrat, le router ne verra pas la différence.

## Deux fournisseurs — lequel choisir ?

| | `view-agent.py` (référence) | `view-agent-direct.py` |
|---|---|---|
| À utiliser quand | le lecteur **ne peut pas** joindre la GUI : il faut l'exposer à la demande | le lecteur joint **déjà** la GUI par un réseau privé (VPN/WireGuard) |
| Lien | `https://user:pass@<aléatoire>.trycloudflare.com/`, meurt après la fenêtre d'inactivité | `<agent>/go?…&s=<hmac>`, signé, stable dans l'historique de la conversation (durée de vie facultative) |
| Navigation | sur `/view`, avant de répondre | au clic (`/go`), depuis la boucle locale du conteneur via `docker exec` |
| Nécessite | `cloudflared` | un accès Docker au conteneur Obsidian (ou un conteneur en réseau hôte) |
| Rien à saisir | identifiants intégrés dans l'URL | la GUI peut demander une fois sa propre connexion |

Les deux parlent le même [contrat](docs/CONTRACT.fr.md) sur le même port : le router se configure de façon identique pour l'un comme pour l'autre.

## Prérequis

- Python **3.8+** (bibliothèque standard seulement — aucune dépendance pip)
- [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) sur la machine (les quick tunnels ne demandent pas de compte Cloudflare)
- Les GUI Obsidian des vaults joignables depuis cette machine (en général des ports de conteneur sur la boucle locale)
- *(facultatif, pour naviguer sur la note)* pour chaque vault, la [Local REST API](https://github.com/coddingtonbear/obsidian-local-rest-api) + le [mcp-router-bridge](https://github.com/tboome33/obsidian-mcp-router-bridge) ≥ 0.2.0 (qui sert la route publique `/open`)

## Démarrage rapide

```bash
git clone --depth 1 https://github.com/tboome33/obsidian-mcp-router /tmp/obsidian-mcp-router
sudo cp -r /tmp/obsidian-mcp-router/view-agent /opt/view-agent
cd /opt/view-agent
cp config.example.json config.json        # à éditer : bind, vaults, identifiants GUI, points d'accès REST
openssl rand -hex 24 > view-agent.token   # facultatif mais recommandé (2e verrou)
mkdir -p secrets                          # référencé par les entrées *_file de config.json
python3 view-agent.py config.json
```

Faites un test rapide depuis la machine qui exécute le router :

```bash
curl http://<hôte-agent>:27200/health
curl -H "X-View-Token: $(cat view-agent.token)" \
     "http://<hôte-agent>:27200/view?vault=alice&note=Notes%2Fhello.md"
```

Puis configurez l'instance du router :

```
OBSIDIAN_ROUTER_VIEW_AGENT_URL=http://<hôte-agent>:27200
OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN=<contenu de view-agent.token>
```

Pour un usage réel, lancez-le avec **systemd** ([deploy/view-agent.service](deploy/view-agent.service)) ou avec le **lanceur cron** ([deploy/start-view-agent.sh](deploy/start-view-agent.sh), `@reboot` + reprise après plantage en `*/2`).

## Configuration

Tout se trouve dans `config.json` (voir [config.example.json](config.example.json) — chaque clé est documentée sur place). Les points principaux :

| Clé | Défaut | Remarques |
|---|---|---|
| `bind` / `port` | `127.0.0.1` / `27200` | Gardez-le sur une interface **privée** (boucle locale ou IP VPN/WireGuard) + filtrez le port au pare-feu. |
| `idle_timeout_s` | `1800` | Fenêtre de fermeture automatique du tunnel. Généreuse = tunnels chauds pendant toute une conversation. |
| `token_file` | `view-agent.token` | Quand le fichier existe, `/view` exige le `X-View-Token` correspondant. |
| `vaults.<name>.gui_url` | — | La GUI locale que le tunnel expose. |
| `vaults.<name>.gui_user` / `gui_password[_file]` | — | Intégrés dans l'URL renvoyée (`https://user:pass@…`). |
| `vaults.<name>.open_url` / `open_api_key[_file]` | — | Facultatif : faire naviguer Obsidian sur la note avant de répondre. |

Les secrets référencés en `*_file` sont relus à chaque utilisation — vous pouvez les changer sans redémarrer.

## Fournisseur direct (sans tunnel)

`view-agent-direct.py` sert le cas où la GUI Obsidian du vault (par exemple un conteneur Selkies) est **déjà** joignable par le lecteur sur un réseau privé. Au lieu d'ouvrir un tunnel, `/view` renvoie un lien signé vers l'agent lui-même ; au clic, `/go` vérifie la signature, fait naviguer Obsidian sur la note et redirige vers la GUI. Raisons et détails du contrat : [docs/CONTRACT.fr.md → Fournisseurs sans tunnel](docs/CONTRACT.fr.md#fournisseurs-sans-tunnel).

**Vaults de bureau** (`open_mode: "obsidian-uri"`) : un vault servi par l'Obsidian de bureau du lecteur n'a pas de GUI web et ne peut pas être piloté depuis l'hôte de l'agent (la route `/open` du bridge est réservée à la boucle locale sur cette machine). `/go` vérifie alors la signature et le chemin, puis répond `302 obsidian://open?vault=<obsidian_vault>&file=<note>` : c'est l'Obsidian du lecteur qui ouvre lui-même la note. Utile seulement depuis la machine où tourne cet Obsidian ; l'ancre de titre n'est pas transmise (`obsidian://open` n'a pas de paramètre de titre).

**Détection des vaults** (`detect`) : un vault absent de `vaults` est classé à partir de deux indices facultatifs que le router ajoute à `/view` ([contrat → Indices sur le vault](docs/CONTRACT.fr.md#indices-sur-le-vault)) : `rest`, l'origine de la Local REST API du vault telle que le router la joint, et `obsidian_name`, son libellé dans Obsidian.

| L'hôte de `rest` est… | Classement |
|---|---|
| l'hôte de cet agent (boucle locale, `bind`, l'hôte de `self_url`, `detect.local_hosts`) | **le seul** conteneur en marche qui publie ce port → `docker-exec` sur lui (par ID de conteneur hexadécimal, sur le port côté conteneur) + redirection vers le `public_url` sur lequel s'accordent les entrées `vaults` de ce même conteneur (voir `detect.gui_url`), sinon vers le port hôte qui publie sa GUI (`detect.gui_container_ports`, URL tirée de `detect.gui_url`) |
| dans `detect.desktop_hosts` (IP, CIDR ou nom) | `obsidian-uri` avec `obsidian_name` (obligatoire) |
| tout autre cas, ou indices absents ou invalides | `4xx` explicite, aucun lien |

Règles : une entrée `vaults` l'emporte toujours ; la détection exige à la fois `token_file` et un secret de signature ; les indices voyagent dans le lien `/go` sous sa signature, et `/go` classe de nouveau au clic (un conteneur recréé est retrouvé, un conteneur arrêté reçoit une page d'erreur explicite). Docker n'est interrogé qu'avec `docker ps --no-trunc -q` et `docker inspect --type container <ids>`, où chaque ID est d'abord vérifié comme étant composé de 64 chiffres hexadécimaux ; l'inventaire est gardé en cache `detect.cache_s` secondes (10 par défaut). Aucun port publié sur le bon hôte, deux conteneurs sur un port, pas de port GUI (ni de `public_url` configuré pour ce conteneur), un hôte distant non listé : tous donnent `400` avec la raison. Docker injoignable, ou plus lent que le délai de détection de 5 s (attente du verrou comprise), donne `503`. Un vault détecté, même sans note, reçoit toujours un lien `/go` signé.

Pourquoi `docker exec` : la route `/open` du bridge ne répond qu'aux appelants de la boucle locale. Depuis l'hôte, un port publié par Docker présente l'IP du pont Docker, donc l'appel reçoit `403`. L'agent lance donc `curl http://127.0.0.1:<port>/open/...` **à l'intérieur** du conteneur. Avec un conteneur en réseau hôte, `open_mode: "http"` l'appelle directement.

```bash
# depuis le dossier view-agent/ d'un clone d'obsidian-mcp-router :
#   git clone --depth 1 https://github.com/tboome33/obsidian-mcp-router && cd obsidian-mcp-router/view-agent

# 0. sur l'hôte qui exécute le conteneur Obsidian — contrôles en lecture seule, affiche les valeurs de configuration
bash deploy/preflight-direct.sh 27180

# 1. installation
sudo useradd -r -s /usr/sbin/nologin -G docker viewagent        # si absent
sudo mkdir -p /opt/view-agent-direct
sudo cp view-agent-direct.py /opt/view-agent-direct/
sudo cp config.direct.example.json /opt/view-agent-direct/config.json   # à éditer : bind, self_url, vaults
openssl rand -hex 24 | sudo tee /opt/view-agent-direct/view-agent.token >/dev/null
openssl rand -hex 24 | sudo tee /opt/view-agent-direct/link.secret >/dev/null
sudo chown -R viewagent:viewagent /opt/view-agent-direct
sudo chmod 600 /opt/view-agent-direct/view-agent.token /opt/view-agent-direct/link.secret

# 2. service + pare-feu (l'hôte du router appelle /view, le navigateur du lecteur suit /go)
sudo cp deploy/view-agent-direct.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now view-agent-direct
sudo ufw allow from <votre-sous-réseau-vpn> to any port 27200 proto tcp
```

Clés de configuration en plus des `bind` / `port` / `token_file` de l'implémentation de référence :

| Clé | Défaut | Remarques |
|---|---|---|
| `self_url` | `http://<bind>:<port>` | URL de base sous laquelle le **navigateur du lecteur** joint l'agent. |
| `link_secret_file` | `link.secret` | Secret HMAC des liens `/go`. Absent : signature avec le jeton. Les deux absents : pas de signature. |
| `link_ttl_s` | `0` | `0` = liens stables. `> 0` = `/go` répond `410` après ce nombre de secondes, et `/view` le signale comme `idle_timeout_s`. |
| `navigate_on_view` | `false` | `true` navigue aussi sur `/view`, ce qui fait sauter Obsidian à chaque note que le router écrit. |
| `report_host_memory` | `false` | `true` répond à `GET /memory` avec la mémoire de **cette machine** (Linux). Ne l'activez que là où l'agent tourne sur le serveur lui-même, pas dans un conteneur. Le jeton est toujours nécessaire. |
| `vaults.<name>.public_url` | — | La GUI telle que le lecteur la voit ; cible de la redirection. |
| `vaults.<name>.open_mode` | `docker-exec` | `docker-exec` (`container`, `open_port`) · `http` (`open_url`) · `none` · `obsidian-uri` (`obsidian_vault` ; pas de `public_url`). |
| `vaults.<name>.obsidian_vault` | — | `obsidian-uri` seulement : le nom du vault tel que le connaît l'Obsidian de bureau du lecteur. |
| `detect.enabled` | `true` | Classer les vaults absents de `vaults` à partir des indices du router. Dans ce cas, `vaults` peut être vide. |
| `detect.desktop_hosts` | `[]` | Hôtes dont les vaults s'ouvrent dans l'Obsidian de bureau du lecteur. Vide = aucun vault de bureau n'est jamais détecté. |
| `detect.local_hosts` | `[]` | Noms ou IP supplémentaires de cet hôte (la boucle locale, `bind` et l'hôte de `self_url` sont implicites). |
| `detect.gui_container_ports` | `[3001]` | Port(s) GUI côté conteneur, le premier publié l'emporte. S'il est publié sur plusieurs ports hôte (un conteneur partagé avec une origine par vault), c'est le port hôte le plus bas qui est utilisé. |
| `detect.gui_url` | `https://{host}:{port}/` | URL de la GUI côté lecteur ; `{host}` = l'hôte de `rest` (l'hôte de `self_url` quand celui-ci est la boucle locale). Doit être `http(s)://{host}:{port}` plus un chemin facultatif : la redirection arrive exactement sur l'hôte et le port dont la publication a été vérifiée, jamais sur un hôte fixe ni un proxy. N'est pas utilisée quand les entrées `docker-exec` de `vaults` pour le même conteneur (même nom, même `docker_path`) portent toutes le même `public_url` `http(s)` valide (ASCII : écrivez une adresse internationalisée sous sa forme encodée ; une adresse IPv6 sans zone telle que `%eth0`, qui ne veut rien dire sur l'appareil du lecteur ; pas de port vide ni de port 0) dont l'hôte n'est pas un de ceux que l'agent connaît comme les siens (boucle locale, `bind`, l'hôte de `self_url`, `detect.local_hosts`) : cette adresse, en général le nom d'un proxy, est réutilisée. Pour un de ses propres hôtes, ce sont les ports publiés qui décident. L'agent vérifie quel conteneur il fait naviguer, pas quel bureau sert un proxy : c'est à vous de faire en sorte que `public_url` pointe toujours sur la GUI de ce conteneur. |
| `detect.cache_s` | `10` | Nombre de secondes pendant lesquelles un inventaire Docker est réutilisé (un échec de Docker : au plus 5 s). |
| `detect.docker_path` / `detect.curl_path` | `docker` / `curl` | Programmes utilisés pour les vaults détectés (curl s'exécute à l'intérieur du conteneur). |
| `vaults.<name>.open_scheme` | `http` | `docker-exec` : `https` quand `open_port` est le port TLS de l'API REST (curl `-k`, sur la boucle locale). Un vault détecté l'utilise quand son indice `rest` est en `https`. |

La réponse de `/view` indique aussi `open_mode` et `source` (`config`, `container <nom>` ou `desktop <hôte>`) pour le diagnostic.

Ce que contient le lien : le nom du vault, le chemin de la note, une ancre et une expiration facultatives, pour un vault détecté les indices du router (`r` = origine REST, `o` = nom Obsidian), et une signature. Aucun identifiant. Le suivre ne fait que naviguer et rediriger vers une GUI qui est déjà privée et garde sa propre authentification.

## Modèle de sécurité (défense en profondeur)

1. **Réseau** — l'agent n'écoute que sur une interface privée ; filtrez le port au pare-feu pour ce réseau (par exemple `ufw allow from <votre-sous-réseau-vpn> to any port 27200 proto tcp`).
2. **Jeton** — avec `view-agent.token` en place, seul le router (qui détient le même secret) peut fabriquer des liens ; les autres hôtes du réseau privé reçoivent `401`.
3. **Exposition éphémère** — des noms d'hôte `*.trycloudflare.com` impossibles à deviner, qui meurent après la fenêtre d'inactivité. La GUI n'est jamais un service exposé en permanence.
4. **Authentification de la GUI** — l'authentification basique de la GUI reste le dernier verrou tant qu'un tunnel est ouvert.

Ce que contient le lien renvoyé : l'identifiant et le mot de passe de la GUI **dans l'URL** (c'est tout l'intérêt — un clic, rien à saisir). Traitez un lien ainsi fabriqué comme un cookie de session : il est aussi sensible que la GUI qui est derrière, aussi longtemps que vit le tunnel.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

La suite de tests n'utilise que la bibliothèque standard — elle démarre le vrai gestionnaire HTTP sur un port éphémère avec un faux lanceur de tunnel (cloudflared n'est pas nécessaire) : forme du contrat, barrière du jeton, `400` pour un vault inconnu, réutilisation du tunnel, `502` en cas d'échec du tunnel, nettoyage des tunnels inactifs, navigation `/open` avec authentification Bearer. La suite du fournisseur direct simule la navigation d'Obsidian (Docker n'est pas nécessaire) : forme du lien signé, navigation et redirection au clic, mauvaise signature, expiration signée, page d'échec échappée — et, avec un faux `docker` qui enregistre chaque argv, la détection des vaults : classement conteneur et bureau, priorité à la configuration manuelle, erreurs d'ambiguïté et de GUI manquante, indices signés, validation de la sortie de Docker lui-même.

## Organisation du dépôt

```
view-agent.py              l'agent de référence (un seul fichier, bibliothèque standard seule)
view-agent-direct.py       le fournisseur sans tunnel (un seul fichier, bibliothèque standard seule)
config.example.json        modèle de configuration documenté pour view-agent.py  (à copier → config.json)
config.direct.example.json modèle de configuration documenté pour view-agent-direct.py
docs/CONTRACT.md           le contrat du fournisseur /view (normatif)
deploy/                    unités systemd, lanceur cron, contrôles préalables du fournisseur direct
tests/                     suites unittest (ni cloudflared ni Docker nécessaires)
```

## Licence

[PolyForm Shield 1.0.0](LICENSE), avec l'[autorisation supplémentaire](../LICENSE-COMMERCIAL.md) — comme obsidian-mcp-router. Les versions jusqu'à la v0.140.1 restent sous Apache 2.0.
