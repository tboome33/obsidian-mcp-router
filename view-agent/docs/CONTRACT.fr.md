# Le contrat du fournisseur `/view`

🇬🇧 [Read this page in English](CONTRACT.md)

Ce document est le **contrat normatif** entre [obsidian-mcp-router](https://github.com/tboome33/obsidian-mcp-router) et un *fournisseur de liens de lecture*. Le router n'est lié qu'à **ce contrat HTTP** — pas à une implémentation, un hôte ou une technologie de tunnel en particulier. Ce dépôt livre deux fournisseurs — `view-agent.py`, l'implémentation de référence (GUI en conteneur + quick tunnels Cloudflare), et `view-agent-direct.py` (liens signés vers une GUI que le lecteur peut déjà joindre, sans tunnel ; voir [Fournisseurs sans tunnel](#fournisseurs-sans-tunnel)) ; tout ce qui respecte cette page peut le remplacer (une future application web pourrait servir des liens magiques signés, note par note, à travers ce même contrat).

Le router utilise le contrat depuis `src/helpers/view-link.mjs` (`fetchViewLink`), dans deux modes :

| Mode | Déclencheur | Délai maximal |
|---|---|---|
| **Explicite** | l'outil MCP `get_view_link` | 25 s |
| **Anticipé** | injection automatique d'un champ `viewLink` dans le résultat de chaque écriture de note | **6 s** + un coupe-circuit |

Un fournisseur se configure sur une instance du router avec deux variables d'environnement :

```
OBSIDIAN_ROUTER_VIEW_AGENT_URL    obligatoire — URL de base du fournisseur (sans chemin)
OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN  facultative — secret partagé, envoyé dans X-View-Token
```

Quand `OBSIDIAN_ROUTER_VIEW_AGENT_URL` n'est pas définie, toute la fonction est invisible : `get_view_link` n'apparaît même pas dans la liste, et les écritures ne portent pas de `viewLink`.

---

## Requête

```
GET {base}/view?vault=<nom>&note=<chemin>
```

| Partie | Obligatoire | Sémantique |
|---|---|---|
| `vault` (query) | oui | Le **nom canonique du vault**, tel que le router l'a résolu. Le fournisseur décide des noms de vault qu'il sert. |
| `note` (query) | non | Chemin de la note relatif au vault (encodé en URL par le router, par exemple `Voyages%2Ftrip.md`). Quand il est présent, le fournisseur DEVRAIT faire en sorte que l'interface du vault affiche cette note **au plus tard au moment où l'utilisateur suit l'`url` renvoyée** — soit avant de répondre (c'est ce que fait l'implémentation de référence), soit au clic (un fournisseur dont l'`url` renvoie vers lui-même). Au mieux de ses possibilités : un échec de navigation NE DOIT PAS faire échouer la réponse. |
| `rest` (query) | non | *Indice sur le vault.* L'origine de la Local REST API du vault **telle que le router la joint** : `scheme://host:port`, rien d'autre (pas d'identifiants, pas de chemin). Voir [Indices sur le vault](#indices-sur-le-vault). |
| `obsidian_name` (query) | non | *Indice sur le vault.* Le nom du vault **à l'intérieur d'Obsidian**, le libellé qu'attend `obsidian://open?vault=` (il diffère souvent du nom canonique du router). |
| `X-View-Token` (header) | non | Présent si et seulement si `OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN` est défini sur l'instance du router. Un fournisseur qui exige un jeton DOIT répondre `401` quand la valeur est absente ou fausse. |

Le router n'envoie jamais de corps, n'utilise jamais d'autre méthode et n'ajoute jamais de segment de chemin supplémentaire.

### Indices sur le vault

Ils sont facultatifs et additifs : un fournisseur qui ne les connaît pas les ignore, et un router qui ne les envoie pas obtient le comportement actuel. Ils permettent à un fournisseur de servir un vault que personne ne lui a déclaré, en le classant à partir de ce que le router sait déjà :

- le router n'envoie que ce qu'il détient **sans secret** : l'origine REST (jamais la clé d'API, jamais de userinfo) et le libellé Obsidian quand il en connaît un ;
- un fournisseur DOIT traiter les indices comme des affirmations à classer, jamais comme des ordres : les valider, ne jamais les placer dans une ligne de commande (tout au plus faire correspondre une valeur validée à un choix fixe, par exemple le schéma qui sélectionne `http` ou `https`), et répondre par un **4xx** avec un `error` explicite quand ils ne lui permettent pas de classer le vault — jamais un lien deviné ;
- la configuration propre d'un fournisseur pour un vault l'emporte toujours sur les indices ;
- un fournisseur qui transporte des indices dans un lien sur lequel il agira plus tard DOIT les signer avec le reste du lien.

`view-agent-direct.py` se sert de `rest` pour distinguer un vault servi par un conteneur sur son propre hôte (le seul conteneur qui publie ce port) d'un vault ouvert dans l'Obsidian de bureau d'un lecteur (l'hôte figure dans son `detect.desktop_hosts`), et de `obsidian_name` pour construire le lien `obsidian://` de ce dernier.

## Réponse en cas de succès

`200` avec un objet JSON :

| Champ | Type | Obligatoire | Sémantique |
|---|---|---|---|
| `url` | chaîne, non vide | **oui** | Une URL **prête pour le navigateur**, sur laquelle l'utilisateur peut cliquer sans rien avoir à saisir. Si l'interface visée est derrière une authentification basique, intégrez les identifiants (`https://user:pass@host/`). Un fournisseur PEUT renvoyer une URL qui n'est joignable que depuis le réseau privé sur lequel se trouve le lecteur (VPN/WireGuard), et PEUT laisser à la GUI elle-même une unique demande de connexion quand il ne détient aucun identifiant à intégrer. C'est le seul champ que le router valide. |
| `idle_timeout_s` | nombre | recommandé | Nombre de secondes avant que le lien ne meure (fenêtre d'inactivité pour un tunnel, durée de vie fixe pour un lien signé). Repris par `get_view_link` sous le nom `expiresInSeconds`. **Omettez-le** quand le lien n'expire pas — n'envoyez jamais une valeur qui annoncerait une fausse expiration. |
| *tout autre champ* | — | non | Ignoré par le router (l'implémentation de référence renvoie aussi `raw_url`, `vault`, `note` pour le débogage). |

## Réponses d'erreur

Renvoyez du JSON `{"error": "<raison lisible par un humain>"}` — le router fait remonter `.error` dans ses diagnostics. La **classe du code de statut porte un sens dont dépend** le coupe-circuit du router sur le chemin anticipé :

| Classe | Signification pour le router | Exemples |
|---|---|---|
| **4xx** | Condition *propre à un vault / permanente*. Ne déclenche **PAS** le coupe-circuit — un vault non pris en charge ne doit jamais supprimer les liens des vaults en bonne santé. | `400` vault inconnu · `401` jeton faux ou absent |
| **5xx** | Panne de *santé du fournisseur* (passagère). Compte pour le coupe-circuit (3 échecs passagers consécutifs → le router saute les appels anticipés pendant 60 s). | `502` le tunnel n'a pas démarré · `500` tout imprévu |

Les erreurs de transport et les dépassements de délai sont traités comme des 5xx (passagers).

## Attentes en matière de temps de réponse

- Une cible **chaude** (tunnel ou session déjà en place) devrait répondre en **bien moins de 1 s** — le chemin anticipé s'ajoute à chaque écriture de note.
- Un démarrage à **froid** peut prendre environ 15 à 25 s (négociation cloudflared **plus enregistrement en périphérie** — voir ci-dessous). Cela dépasse le délai anticipé de 6 s : l'écriture porte alors un `viewLinkError` au lieu d'un lien, et l'appel suivant (ou un `get_view_link` explicite, avec un budget de 25 s) obtient le tunnel désormais chaud. C'est attendu et acceptable.
- Gardez les cibles chaudes avec une fenêtre d'inactivité généreuse (la valeur par défaut de l'implémentation de référence est 1800 s), pour qu'au plus le **premier** lien d'une conversation paie le démarrage à froid.
- **L'`url` renvoyée DOIT être joignable au moment où elle est renvoyée.** cloudflared affiche l'URL du quick tunnel dès l'*attribution*, quelques secondes avant que la périphérie n'*enregistre* réellement la connexion — un utilisateur qui clique dans cet intervalle reçoit l'erreur Cloudflare 1033 (bug de terrain, 2026-06-10). L'implémentation de référence attend la ligne de journal locale `Registered tunnel connection` (réglage `register_wait_s`, 30 s par défaut, + `register_grace_s`, 1,5 s par défaut) avant de répondre. Les fournisseurs NE DOIVENT PAS, à la place, sonder depuis l'hôte la disponibilité de l'URL publique : une bizarrerie de sortie réseau (par exemple un IPv6 défaillant) transforme la sonde en un faux juge qui tue des tunnels en bonne santé.

## Point de contrôle de santé (facultatif, recommandé)

```
GET {base}/health   →  200 {"ok": true, ...}
```

Le router ne s'en sert pas ; il est utile pour la reprise après plantage via cron et pour la surveillance (le lanceur de référence l'interroge avec curl avant de décider de relancer). Comme il ne demande pas de jeton, il ne doit rien laisser filtrer d'exploitable — l'implémentation de référence renvoie les noms des vaults servis et le **nombre** de tunnels actifs, jamais les URL des tunnels en cours (ce sont justement les noms d'hôte impossibles à deviner que protège la barrière du jeton).

## Point de contrôle de la mémoire (facultatif)

```
GET {base}/memory      X-View-Token: <jeton>
200 {"totalBytes": 8589934592, "availableBytes": 3221225472}
```

La mémoire du **serveur entier** sur lequel tourne le fournisseur, interrogée, sur demande, par `read_server_memory` du router, une fois, dans un délai de 3 s. Ce point est indépendant de `/view` et de `/health`.

- Des nombres entiers d'octets. `availableBytes` est ce que le système pourrait encore donner (`MemAvailable` sous Linux), jamais la mémoire simplement libre.
- **Désactivé tant que l'opérateur ne l'a pas activé**, car lui seul sait que le fournisseur voit le serveur et non la vue propre d'un conteneur. Désactivé, ou non pris en charge : `404`.
- Un jeton est **toujours** exigé, même là où `/view` est laissé ouvert : `503` quand aucun n'est configuré, `401` quand il est faux.
- `503` quand le chiffre ne peut pas être lu. N'envoyez jamais d'estimation.
- Le chiffre est celui de l'instant : envoyez `Cache-Control: no-store`. Le router refuse une réponse qui porte `Age`.

`view-agent-direct.py` l'implémente (`report_host_memory`) ; `view-agent.py` non.

## Attentes de sécurité envers un fournisseur

1. **N'écouter que sur un réseau privé** (boucle locale ou interface VPN/WireGuard) et filtrer le port au pare-feu en conséquence. Le router vous joint par ce saut privé.
2. **Prendre en charge la barrière du jeton**, pour que seul le router — et non chaque hôte du réseau privé — puisse fabriquer des liens.
3. **Garder une exposition éphémère** : ce qui ne doit pas durer, c'est l'*exposition* de l'interface du vault, pas le lien lui-même. Un fournisseur qui ouvre un chemin vers l'interface (un tunnel) le referme après une fenêtre d'inactivité, derrière un nom d'hôte impossible à deviner. Un fournisseur dont l'interface est déjà privée (joignable uniquement par le réseau privé, derrière sa propre authentification) PEUT renvoyer des liens stables, à condition qu'ils soient signés pour que personne d'autre ne puisse en forger un. Dans les deux cas, un fournisseur ne doit jamais faire de l'interface d'un vault un service exposé en permanence.
4. **Ne jamais journaliser ni répéter de secrets** (jetons, mots de passe de GUI, clés d'API) ailleurs que dans l'`url` renvoyée elle-même.

## Fournisseurs sans tunnel

Quand le lecteur peut déjà joindre la GUI du vault par le réseau privé (par exemple un Obsidian diffusé sur le web à travers WireGuard), un tunnel n'apporte rien. `view-agent-direct.py` montre le modèle :

- `/view` renvoie un lien **vers le fournisseur lui-même**, `{self_url}/go?v=<vault>&n=<note>[&h=<ancre>][&e=<exp>]&s=<sig>`, où `sig` est un HMAC-SHA256 portant sur le vault, la note, l'ancre et l'expiration. Pour un vault configuré, la fabrication est un pur calcul, largement sous le budget anticipé de 6 s. Pour un vault détecté, il inspecte aussi Docker (deux commandes fixes) dans un délai de 5 s qui comprend l'attente du verrou de l'inventaire, chaque commande recevant au plus 2,5 s de ce qui reste ; un Docker plus lent ou occupé donne une erreur (`503`), jamais un lien deviné. `/view` ne navigue pas, sauf si `navigate_on_view` est activé, ce qui ajoute jusqu'à 8 s et est désactivé par défaut. Le lien reste valable dans l'historique de la conversation (`e` seulement quand une durée de vie est configurée).
- Au clic, `/go` vérifie la signature en temps constant, fait naviguer Obsidian, puis répond `302` vers la GUI. `/go` est suivi par le navigateur du lecteur, pas par le router : il n'a pas de budget de 6 s. Pour un vault détecté, il refait la détection avant de naviguer et de nouveau avant la redirection, chacune avec son propre délai de 5 s, autour d'une navigation bornée à 8 s — au plus environ 18 s dans le pire cas, bien moins d'une seconde normalement. Une navigation qui échoue donne une page d'erreur explicite, jamais une redirection silencieuse ; cette page renvoie vers la GUI pour un vault configuré seulement (le port GUI d'un vault détecté a pu être réutilisé).
- La navigation appelle la route click-to-open du bridge **depuis la boucle locale de la machine ou du conteneur qui fait tourner Obsidian** (`docker exec <conteneur> curl http://127.0.0.1:<port><préfixe>...`), où `<préfixe>` est celui que le bridge annonce dans `GET /ping` (`openPrefix` : `/mcp-router-bridge/open/` sur le bridge 0.10.0+, puisque Local REST API 5.4.0 réserve `/open/` ; `/open/` pour un bridge plus ancien). La route est réservée à la boucle locale par conception, et un port publié par Docker présente l'IP du pont Docker au lieu de la boucle locale, si bien que l'appeler depuis l'hôte donne `403`.
- Naviguer au clic plutôt que sur `/view`, voilà ce que permet la règle assouplie sur `note` ci-dessus : le chemin anticipé appelle `/view` à chaque écriture de note, et naviguer à ce moment-là ferait sauter Obsidian à chaque écriture.
- Pour un vault avec lequel il n'a pas été configuré, les [indices sur le vault](#indices-sur-le-vault) voyagent dans le lien (`&r=…&o=…`) sous la même signature, et `/go` classe de nouveau le vault au clic : un conteneur recréé est ainsi retrouvé, et un conteneur disparu reçoit une page d'erreur explicite. Un vault détecté reçoit toujours un tel lien `/go` signé, même sans note (conteneur ou bureau) ; une URL brute de GUI ou une URI `obsidian://` n'est renvoyée sans note que pour les vaults configurés, comme auparavant.

Le navigateur du lecteur doit joindre le fournisseur (il suit `/go`) : la règle du réseau privé et du pare-feu couvre donc la machine du lecteur autant que l'hôte du router.

## Exemple détaillé

```
GET http://192.0.2.10:27200/view?vault=alice&note=Notes%2Fhello.md
X-View-Token: 3f9c…

200 {"url": "https://obsidian:s3cret@random-words.trycloudflare.com/",
     "raw_url": "https://random-words.trycloudflare.com",
     "vault": "alice", "note": "Notes/hello.md", "idle_timeout_s": 1800}
```

Le router renvoie alors cette `url` comme champ `url` de `get_view_link`, comme champ `viewLink` injecté automatiquement dans le résultat des écritures de notes (router ≥ 0.29.0), et depuis `open_in_obsidian` pour les vaults distants (router ≥ 0.30.0).
