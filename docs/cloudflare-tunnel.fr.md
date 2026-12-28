# Exposer un vault au moyen d'un tunnel Cloudflare

🇬🇧 [Read this page in English](cloudflare-tunnel.md)

Ce guide vous explique pas à pas comment rendre un vault Obsidian local accessible de partout en HTTPS au moyen d'un [tunnel Cloudflare](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), avec une authentification facultative par Cloudflare Access. Une fois le tunnel en place, le router de n'importe quelle autre machine peut parler au vault comme s'il était local.

Il y a trois niveaux de finition, de « 5 minutes, sans compte » à « installation solide avec une authentification devant » :

- [Niveau 0 — Quick Tunnel (sans compte Cloudflare, URL éphémère)](#niveau-0--quick-tunnel)
- [Niveau 1 — Tunnel nommé (votre propre domaine, URL stable)](#niveau-1--tunnel-nommé)
- [Niveau 2 — Tunnel nommé + Cloudflare Access (authentification)](#niveau-2--tunnel-nommé--cloudflare-access)

Si vous ne voulez pas vous occuper de cloudflared vous-même, le futur [plugin Obsidian Cloudflare Tunnel](https://github.com/tboome33) (nom de code du projet : `Obsidian - Plugin - Cloudflare Tunnel`) automatisera tout cela depuis l'intérieur d'Obsidian.

---

## Niveau 0 — Quick Tunnel

**Vous obtenez** : une URL `https://<random-words>.trycloudflare.com` qui dure aussi longtemps que `cloudflared` tourne.
**Vous fournissez** : rien. Ni compte Cloudflare, ni domaine.
**Réserve** : l'URL change à chaque redémarrage. Quiconque a l'URL **et** votre clé d'API peut lire et écrire votre vault. Considérez-la comme une URL de démonstration à usage unique.

### Sur la machine hôte (celle qui fait tourner Obsidian)

```bash
# Installer cloudflared
winget install --id Cloudflare.cloudflared       # Windows
brew install cloudflared                          # macOS
sudo apt install cloudflared                      # Debian/Ubuntu

# Vérifiez qu'Obsidian est ouvert et que le plugin Local REST API est actif
# (port 27124+ pour le premier vault — voir ~/.claude/obsidian-mcp-router/config.json
# ou les réglages d'Obsidian → Local REST API).

# Démarrer un tunnel éphémère pointant sur l'API REST du vault
cloudflared tunnel --url https://localhost:27125 --no-tls-verify
```

`--no-tls-verify` est nécessaire parce que le plugin Local REST API génère un certificat auto-signé pour `localhost`. Le trajet entre cloudflared et la périphérie de Cloudflare reste un vrai TLS — seul le trajet local sur `127.0.0.1` utilise le certificat auto-signé.

cloudflared affiche une URL publique au démarrage, par exemple :

```
+--------------------------------------------------------------------------------------------+
|  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |
|  https://violet-bear-running-shoes.trycloudflare.com                                       |
+--------------------------------------------------------------------------------------------+
```

### Sur la machine cliente (celle qui fait tourner Claude et le router)

Modifiez `~/.claude/obsidian-mcp-router/config.json` et ajoutez :

```json
{
  ...,
  "remoteVaults": [
    {
      "name": "tradingview-tunnel",
      "baseUrl": "https://violet-bear-running-shoes.trycloudflare.com",
      "apiKey": "<à copier depuis le data.json de l'hôte>",
      "tlsInsecure": false,
      "timeoutMs": 15000
    }
  ]
}
```

Redémarrez Claude. Le router voit désormais le vault. Testez avec `list_vaults` — vous devriez obtenir `online: true` avec une latence d'environ 30-150 ms (aller-retour par la périphérie de Cloudflare).

---

## Niveau 1 — Tunnel nommé

**Vous obtenez** : une URL stable sur votre propre domaine, par exemple `https://vault.mydomain.com`. Elle survit aux redémarrages.
**Il vous faut** : un compte Cloudflare gratuit et un domaine dont les serveurs de noms sont gérés par Cloudflare. Les domaines gratuits (.tk, .ml) fonctionnent ; vous pouvez aussi acheter un `.com` pour environ 10 $/an chez Cloudflare Registrar.

### Configuration unique sur l'hôte

```bash
# 1. Authentifier cloudflared avec votre compte Cloudflare
#    Ouvre un navigateur pour OAuth, range le certificat dans ~/.cloudflared/cert.pem
cloudflared tunnel login

# 2. Créer un tunnel nommé — choisissez un nom court
cloudflared tunnel create vault-tradingview
# Tunnel <UUID> créé, avec ses identifiants dans ~/.cloudflared/<UUID>.json

# 3. Diriger le DNS vers le tunnel (Cloudflare crée un enregistrement CNAME pour vous)
cloudflared tunnel route dns vault-tradingview vault.mydomain.com
```

### Configuration d'entrée (ingress) persistante

Créez `~/.cloudflared/config.yml` (ou `%USERPROFILE%\.cloudflared\config.yml` sous Windows) :

```yaml
tunnel: <UUID-de-l-étape-2>
credentials-file: <chemin-complet-du-json-de-l-étape-2>

ingress:
  - hostname: vault.mydomain.com
    service: https://localhost:27125
    originRequest:
      noTLSVerify: true   # certificat local auto-signé — voir la remarque du niveau 0
  - service: http_status:404
```

### Exécuter comme service

Pour que le tunnel survive aux redémarrages :

```bash
# Windows (à exécuter en tant qu'administrateur)
cloudflared service install
sc start Cloudflared

# macOS
sudo cloudflared service install

# Linux (systemd)
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

### Brancher le router

```json
{
  ...,
  "remoteVaults": [
    {
      "name": "tradingview-remote",
      "baseUrl": "https://vault.mydomain.com",
      "apiKey": "<depuis le data.json de l'hôte>",
      "tlsInsecure": false,
      "timeoutMs": 10000
    }
  ]
}
```

`tlsInsecure: false` parce que Cloudflare présente un vrai certificat Let's Encrypt en périphérie.

> **Remarque de sécurité** : à ce niveau, quiconque devine votre URL **et** possède la clé d'API a un accès complet en lecture et en écriture à votre vault. L'URL n'est pas énumérable (Cloudflare ne l'indexe pas), et la clé d'API fait 64 caractères hexadécimaux aléatoires, si bien qu'une attaque par force brute n'est pas réaliste — mais si l'une ou l'autre fuite, vous devriez renouveler la clé en régénérant le data.json du plugin Local REST API. Ajoutez le niveau 2 si vous voulez une défense en profondeur.

---

## Niveau 2 — Tunnel nommé + Cloudflare Access

**Vous obtenez** : une couche d'authentification devant votre tunnel. Les utilisateurs en navigateur reçoivent des liens magiques par courriel, et les clients machines (le router) s'authentifient avec un jeton de service.
**Il vous faut** : Cloudflare Zero Trust activé (l'offre gratuite accepte jusqu'à 50 utilisateurs).

### Configuration unique de Zero Trust

1. Connectez-vous sur https://one.dash.cloudflare.com/
2. La première fois, Cloudflare vous demande de choisir un sous-domaine d'équipe — par exemple `mydomain.cloudflareaccess.com`. Peu importe lequel, choisissez simplement quelque chose.
3. L'offre gratuite est sélectionnée automatiquement ; confirmez.

### Créer une application Access

Dans le tableau de bord Zero Trust :

1. **Access → Applications → Add an application → Self-hosted**.
2. **Application name** : `Obsidian Vault Tradingview` (ou ce que vous voulez).
3. **Application domain** : `vault.mydomain.com`.
4. **Identity providers** : laissez « One-time PIN » activé (le flux par défaut avec code à usage unique par courriel). Vous pourrez ajouter Google/GitHub/etc. plus tard.
5. **Save**.

### Ajouter une règle d'accès

Décidez maintenant qui peut accéder :

1. Entrez dans l'application → **Policies → Add a policy**.
2. **Action** : Allow.
3. **Configure rules** : Include → Emails → `you@example.com`. Répétez pour chaque propriétaire d'appareil.
4. **Save**.

À ce stade, ouvrir `https://vault.mydomain.com` dans un navigateur déclenche un courriel contenant un code à usage unique. Après vous être authentifié, vous recevez un cookie JWT qui est vérifié à chaque requête suivante.

### Générer un jeton de service (pour le router)

Le router fonctionne sans écran — il ne peut pas suivre un lien magique reçu par courriel. Il utilise à la place un jeton de service :

1. **Access → Service Auth → Service Tokens → Create Service Token**.
2. **Name** : `obsidian-mcp-router-laptop` (ou un par machine).
3. **Save** — Cloudflare vous montre deux valeurs **une seule fois** : un Client ID et un Client Secret. Copiez-les tous les deux immédiatement, ils ne seront plus affichés.

De retour dans les règles de votre application :

1. **Add a policy** → Action : Service Auth.
2. **Include → Service Token → choisissez celui que vous venez de créer**.
3. **Save**.

### Brancher le router avec le jeton de service

```json
{
  ...,
  "remoteVaults": [
    {
      "name": "tradingview-remote",
      "baseUrl": "https://vault.mydomain.com",
      "apiKey": "<depuis le data.json de l'hôte>",
      "tlsInsecure": false,
      "timeoutMs": 10000,
      "extraHeaders": {
        "CF-Access-Client-Id":     "abc123def456.access",
        "CF-Access-Client-Secret": "<le secret que vous avez copié plus haut>"
      }
    }
  ]
}
```

Le router envoie désormais ces deux en-têtes à chaque requête. Cloudflare Access les valide en périphérie et laisse passer la requête jusqu'à votre vault. Depuis un navigateur, vous vous connectez toujours avec le code à usage unique par courriel — même URL, deux méthodes d'authentification en parallèle.

### Vérifier que la règle fonctionne

Essayez d'abord d'atteindre l'URL **sans** aucune authentification :

```bash
curl -i https://vault.mydomain.com/
# Attendu : redirection HTTP 302 vers la page de connexion <team>.cloudflareaccess.com
```

Puis avec le jeton de service :

```bash
curl -i \
  -H "CF-Access-Client-Id: abc123def456.access" \
  -H "CF-Access-Client-Secret: <secret>" \
  -H "Authorization: Bearer <api-key>" \
  https://vault.mydomain.com/
# Attendu : HTTP 200 avec la réponse racine de Local REST API
```

Si le premier appel renvoie 200 sans authentification, la règle n'est pas appliquée. Vérifiez que le domaine de l'application correspond exactement.

---

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `cloudflared` s'arrête dès le lancement | Syntaxe incorrecte dans config.yml, ou port injoignable | Exécutez `cloudflared --no-autoupdate tunnel run --loglevel debug <name>` et lisez l'erreur |
| L'URL Quick Tunnel marche une minute puis meurt | Les Quick Tunnels gratuits ont une limite de session et Cloudflare peut limiter le nombre de requêtes | Passez à un tunnel nommé |
| Le navigateur reçoit des erreurs 521 | Local REST API ne tourne pas sur le port configuré | Vérifiez qu'Obsidian est ouvert et que le plugin est activé |
| Le router obtient `Unable to connect` sur une URL de tunnel | Tunnel arrêté OU DNS non propagé | `cloudflared tunnel info <name>`, `nslookup vault.mydomain.com` |
| Le router obtient un HTTP 302 vers `cloudflareaccess.com` | Règle Cloudflare Access active, mais en-têtes du jeton de service absents ou erronés | Vérifiez que `extraHeaders` correspond à la paire du jeton, et que la règle service-auth inclut ce jeton |
| 502 Bad Gateway | cloudflared ne peut pas atteindre `localhost:27125` | Soit le port a changé (vérifiez `data.json`), soit un autre processus occupe ce port |

## À venir : le plugin

Tout ce qui est décrit ci-dessus relève du « niveau 1 / niveau 2 à la main ». Le projet dédié `Obsidian - Plugin - Cloudflare Tunnel` rassemblera tout cela en un parcours en un clic dans Obsidian : installer le plugin → cliquer sur « Enable tunnel » → choisir éventuellement le mode d'authentification → terminé. Le plugin écrira aussi automatiquement l'entrée `remoteVaults` dans la configuration du router quand les deux tournent sur la même machine.
