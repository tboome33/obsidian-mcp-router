# Déploiement — un vault Obsidian en conteneur sur le serveur (hébergement de vaults, phase 1)

🇬🇧 [Read this page in English](README.md)

> Mode opératoire pour faire tourner un vault Obsidian dans un conteneur `linuxserver/obsidian` (Selkies)
> sur une machine hôte (le serveur), rebranché au router par une ligne d'environnement `VAULT_*`. C'est la
> **clé de voûte** de la roadmap d'hébergement de vaults — un seul conteneur sert trois choses à partir
> d'un unique `/config` en markdown brut : **LiveSync** (→ CouchDB), la **Local REST API**
> (→ router/MCPHub), et l'**interface graphique Selkies** (→ visionneuse web dans un onglet du navigateur).
>
> Générez chaque artefact avec `scripts/gen-obsidian-deploy.mjs` — n'écrivez jamais à la main le JSON
> `VAULT_*` (la sortie du générateur est testée en aller-retour contre l'analyseur du router).

> ⚠️ **PAS déployé automatiquement.** Ces artefacts sont générés puis relus ; c'est un humain qui exécute
> réellement le `docker compose up` / le rechargement de nginx sur le serveur après relecture
> (production).

---

## En bref — générer les artefacts d'un vault

```bash
# Uniquement via WireGuard (mémoire sensible / familiale) — le mode par défaut, le plus sûr
node scripts/gen-obsidian-deploy.mjs \
  --name family --rest-port 27145 --mode wg --wg-host 10.8.0.1 \
  --gui-domain family.example.com --description "Mémoire IA famille"

# HTTPS public (uniquement non médical — le générateur REFUSE --sensitive ici)
node scripts/gen-obsidian-deploy.mjs \
  --name courses --rest-port 27161 --mode public --api-domain courses.example.com

# Sortie JSON (pour les scripts)
node scripts/gen-obsidian-deploy.mjs --name family --rest-port 27145 --mode wg --json
```

La commande affiche : un **service docker-compose**, un **proxy REST nginx** (mode public uniquement), un
**proxy GUI nginx** facultatif (tous les modes, si `--gui-domain` est fourni), et la **ligne
d'environnement `VAULT_*`** — ainsi que des remarques (valeurs à remplacer, rappels de sécurité).

---

## Le modèle réseau (important)

Le port REST et l'interface graphique sont exposés différemment, et la **baseUrl doit correspondre à la
façon dont le port REST est publié** (sinon le router ne peut pas atteindre le vault) :

| Mode | Port REST publié sur | Le router atteint REST via | Bloc REST nginx ? | Interface graphique |
|---|---|---|---|---|
| `wg` | `<wgHost>:<restPort>` (interface WG) | `http://10.8.0.x:<port>` **directement à travers le tunnel** | **non** (direct) | nginx + ACL WG + certificat auto-signé |
| `lan` | `<lanHost>:<restPort>` (interface LAN) | `http://192.168.0.x:<port>` directement | **non** (direct) | nginx + ACL LAN + certificat auto-signé |
| `public` | `127.0.0.1:<restPort>` (boucle locale) | `https://<domain>` → nginx → conteneur | **oui** (Let's Encrypt, le jeton bearer est la porte) | nginx + Let's Encrypt |

- **Le port hôte de l'interface graphique est unique par vault** (`guiPort`, par défaut `restPort + 1000` →
  par exemple `28145`), si bien que plusieurs vaults n'entrent jamais en collision sur `:3001`. Il est
  publié sur `127.0.0.1` et nginx termine le TLS.
- **nginx → conteneur** utilise un `proxy_pass` à variable, avec un `resolver` (`set $upstream … ; resolver
  127.0.0.11 valid=10s;`), ce qui lui permet de se réparer seul quand l'adresse IP Docker du conteneur
  change (la classe d'erreurs 502 du 2026-05-29). Cela suppose que nginx (NPM) partage un réseau Docker
  avec le conteneur obsidian.

> 🔒 **Garde-fou de sécurité** : un vault `--sensitive` ne peut être **que** en `--mode wg` (le générateur
> refuse `public` ET `lan`). Le mode WG lie REST à l'interface WireGuard — injoignable hors du tunnel.

---

## Étapes du déploiement (à exécuter sur le serveur, après relecture)

1. **Générez** les artefacts du vault (voir plus haut). Copiez les blocs obtenus.
2. **Créez le dossier de configuration** (ou laissez LiveSync l'alimenter — voir « Prise en main ») :
   ```bash
   mkdir -p /srv/vaults/family
   ```
3. **Compose** : collez le bloc de service dans `docker-compose.yml`. Remplacez `PASSWORD=<password>`
   par un vrai mot de passe d'interface graphique, puis `docker compose up -d obsidian-<name>`.
4. **Premier démarrage par l'interface graphique** (navigateur → le domaine de l'interface graphique, ou
   `https://127.0.0.1:<guiPort>` en local ; authentification basique avec le mot de passe) :
   - Installez le plugin communautaire **Local REST API** → copiez sa clé d'API.
   - Dans ses réglages, définissez `bindingHost: 0.0.0.0` pour que le port publié soit joignable sur
     l'interface WG/LAN (wg/lan) ou par nginx via le réseau Docker (public), et activez le serveur HTTP
     non sécurisé sur `<restPort>` (le TLS est assuré par le chiffrement WG ou par nginx).
   - Installez **Self-hosted LiveSync** (synchronisation — voir Prise en main) et **mcp-router-bridge**
     (`/search/smart`, ouverture en un clic).
5. **`VAULT_*`** : prenez la ligne générée, remplacez `<token>` par la vraie clé d'API Local REST API de
   l'étape 4, et ajoutez-la à l'environnement de l'instance du router dans `mcp_settings.json` (côté
   serveur ; ne collez jamais la clé dans un chat). `docker restart mcphub`.
6. **nginx** (interface graphique toujours ; REST seulement en mode public) : pour **wg/lan**, générez le
   certificat auto-signé auquel le bloc d'interface graphique fait référence (la commande `openssl` en une
   ligne figure dans le commentaire généré), ou utilisez votre propre autorité de certification. Pour
   **public**, obtenez le certificat Let's Encrypt. Collez le ou les blocs, `nginx -t && nginx -s reload`.
7. **Vérifiez** (voir le Test de recette ci-dessous).

---

## Prise en main de la synchronisation (pousser un vault local → Homelab) — Setup URI de LiveSync

La copie de référence vit dans `/config` sur le serveur ; chaque appareil garde une copie locale
synchronisée via CouchDB (`couchdb.example.com`, uniquement via WG). Pour l'alimenter :

1. **Choisissez UN SEUL appareil source de vérité** (celui qui contient le vrai contenu du vault — par
   exemple votre PC).
   ⚠️ Un seul appareil initialise, sinon vous fusionnez deux arborescences.
2. Sur cet appareil, dans **Self-hosted LiveSync** → pointez vers `https://couchdb.example.com`, base
   `vault_<name>`, définissez la **phrase secrète E2EE** (ou aucune — voir le compromis ci-dessous).
3. Lancez **« Initialize remote database »** → cela pousse le vault local dans CouchDB.
4. **Copiez le Setup URI** (LiveSync → « Copy setup URI ») — une chaîne chiffrée
   `obsidian://setuplivesync?…` contenant l'URL, les identifiants et la phrase secrète.
5. Sur les **autres appareils** (y compris le conteneur du serveur) : collez le Setup URI → **« Fetch from
   remote »** → cela télécharge le vault. Toutes les copies se synchronisent désormais dans les deux sens.

> **Le compromis E2EE ↔ visionneuse côté serveur** : si vous activez la phrase secrète E2EE de LiveSync,
> CouchDB ne voit que des fragments chiffrés — mais le conteneur du serveur a toujours un **`/config` en
> clair** (il détient la phrase secrète), de sorte que la visionneuse graphique et la REST API
> fonctionnent. La protection de cette copie en clair est le **chiffrement du disque au repos +
> l'authentification (WG/bearer)**, pas l'E2EE. Un vault que le serveur ne doit pas pouvoir lire (ni
> visionneuse, ni REST) devrait être seulement synchronisé entre vos appareils et NE PAS être déployé en
> conteneur.

---

## Test de recette (prouve la clé de voûte)

```bash
# 1. La visionneuse graphique se charge dans un navigateur (aucune installation locale) → bureau Obsidian dans l'onglet
#    https://family.example.com  (ou https://127.0.0.1:<guiPort> sur l'hôte)

# 2. LiveSync ↔ CouchDB : modifiez une note dans l'interface graphique, vérifiez un nouveau _rev dans Fauxton
curl -k -u admin:*** https://couchdb.example.com/vault_family | grep doc_count

# 3. La Local REST API répond. wg/lan : directement depuis un client WG/LAN ; public : via nginx.
#    401 sans clé = en vie ; 200 avec le jeton bearer.
curl -H "Authorization: Bearer <token>" http://10.8.0.1:27145/vault/   # wg, depuis un pair WG

# 4. Contrôle d'accès : wg → joignable seulement par le tunnel ; REST public → jeton bearer obligatoire.
curl http://192.168.0.x:27145/   # vault wg depuis le LAN → connexion refusée (lié à WG uniquement)
```

---

## Retour en arrière

```bash
docker compose down obsidian-<name>    # arrêter le conteneur (les données restent dans /config)
# supprimer la ligne VAULT_* de mcp_settings.json + docker restart mcphub
# supprimer/désactiver le ou les blocs server de nginx + nginx -s reload
```

Rien de destructeur : `/config` conserve le markdown ; supprimer la ligne `VAULT_*` fait revenir le router
à sa source précédente pour ce vault (ou l'abandonne).

---

## Fichiers

- `scripts/gen-obsidian-deploy.mjs` — le générateur (pur et testé).
- `.env.example` — les variables que vous remplirez pour chaque vault.
- `examples/` — des exemples de sortie versionnés (`family` en wg, `courses` en public) à titre de référence.
- Tests : `tests/gen-obsidian-deploy.test.mjs` (dont un aller-retour par le `parseEnvVaults` du router).
