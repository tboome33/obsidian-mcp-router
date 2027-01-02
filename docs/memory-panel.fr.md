# Le panneau de la mémoire dans Claude, ChatGPT et Hermes : installer, utiliser, retirer

🇬🇧 [Read this page in English](memory-panel.md)

« Gestion de la mémoire » est un seul panneau, dessiné de la même façon dans trois applications de bureau. Il montre les vaults d'un projet et permet de changer leurs réglages. Cette page dit comment l'installer dans chaque application, ce que chacune peut faire, et comment le retirer.

## Ce qu'il contient

| Endroit | Ce que vous y faites |
|---|---|
| Onglet **Principale** | Voir le vault principal, sa description et ses derniers fichiers. En haut à droite, changer l'accès de l'assistant. La flèche à côté du nom ouvre le choix d'un autre vault principal, avec une recherche ; l'étoile met un vault dans vos favoris, montrés en premier. L'ancien principal reste comme vault secondaire ou quitte le workspace. S'il est aussi le vault familial, il reste toujours comme vault secondaire, avec les droits annoncés ; s'il n'est qu'un autre nom du vault familial, il quitte le workspace. |
| Onglet **Secondaire** | Voir chaque vault lié, changer son droit, le mettre en pause, l'ouvrir, changer ses conventions. Trois boutons en haut, toujours visibles, ouvrent ses trois pages : « Mes vaults » ; « Ajouter ou retirer », avec deux listes côte à côte, où vous cochez un ou plusieurs vaults puis appuyez sur → pour les ajouter ou sur ← pour les retirer (aucune note n'est effacée ; dans un panneau étroit, les listes sont l'une sous l'autre et les flèches sont ↓ et ↑) ; « Accès et recherche », qui limite le projet à son vault principal et dit jusqu'où l'assistant peut chercher. Cette limite est un réglage enregistré : un assistant déjà ouvert peut ne la suivre qu'après son redémarrage, et il faut que le vault principal soit activé. |
| Onglet **Family** | Voir le vault familial une fois qu'il est activé dans ce projet, et limiter ses fichiers à un dossier. |
| **Paramètres** (la roue crantée, en haut à droite) | Ce qui dépasse un vault, en quatre onglets décrits plus bas. Une ligne, sous les onglets, dit où le réglage s'applique. « ← Retour aux vaults », ou la roue crantée à nouveau, ramène aux vaults. |
| Le **cerveau**, à côté de la roue crantée | La bibliothèque : un dessin de tous vos vaults, expliqué plus bas. Il prend toute la place ; un nouveau clic le referme et ramène à la page où vous étiez. Il est là dans les paramètres aussi. |

### Les quatre onglets des paramètres

| Onglet | Où cela s'applique | Ce que vous y réglez |
|---|---|---|
| **Ce workspace** | Ce workspace seulement | Quand l'assistant prend l'initiative d'enregistrer une information, et l'accès au vault familial. |
| **Automatismes** | Ce workspace seulement | Ce que Claude fait de lui-même à certains moments (les *hooks*), une fiche par hook. |
| **Affichage** | Toutes les applications | Le nombre de fichiers récents dans chaque tuile, de 1 à 100 (10 par défaut). Il est gardé pour le workspace ouvert : les autres gardent le leur. |
| **Administration** | Cet ordinateur | Créer, enregistrer ou retirer un vault, les mises à jour, et l'accès depuis tous les workspaces. |

**« Accès depuis tous les workspaces »** liste les vaults que l'assistant atteint même là où ils ne sont pas liés ; ce choix se fait dans Claude. Trois exceptions : un workspace limité à son vault principal, un vault en pause dans un workspace, et tout droit plus strict. Cette liste ne compte que si le routeur est réglé sur `"vaultReach": "declared"` ; sans ce réglage, tous les vaults enregistrés sont déjà accessibles, avec les mêmes exceptions, et la page le dit. Le vault familial, lui, reste réservé aux workspaces où il est activé : le choisir le retire de cette liste, sous tous ses noms, et choisir plus tard un autre vault familial ne l'y remet pas.

**« Enregistrer un vault distant »** n'accepte qu'une adresse privée, celle de votre réseau ou de votre VPN (par exemple `https://10.0.0.5:27124`) : une adresse publique est refusée. **« Retirer un vault du routeur »** garde les notes ; un vault encore lié à un workspace est refusé, et le panneau dit lequel.

### Les conventions et les automatismes

Ces deux pages se présentent de la même façon. Chaque fonction a sa fiche : son nom, une phrase qui dit ce qu'elle fait, et un interrupteur, à droite quand elle est activée. L'interrupteur est pâle quand la fonction ne se change pas ici : les hooks se règlent seulement dans Claude, et un hook activé pour tout l'ordinateur ne se change pas par workspace. Ce qui est toujours activé porte un cadenas.

Actionner un interrupteur ne change encore rien : une barre apparaît en bas, avec « Annuler » et le bouton d'enregistrement, qui applique tous vos choix ensemble. Dans Claude, ce bouton est votre accord ; dans ChatGPT et Hermes, l'application vous pose encore sa propre question. Les autres réglages groupés marchent de la même façon, sauf le nombre de fichiers récents : il ne change que l'affichage, et le bouton suffit partout.

« En savoir plus » déplie une aide plus longue, avec un exemple et le bouton « Lire le guide complet sur GitHub » si l'application sait ouvrir une page ; si la page ne s'ouvre pas, le panneau affiche son adresse à copier. Une page contient autant de fiches que le panneau peut en montrer. En bas, une barre toujours visible mène aux autres pages.

## La bibliothèque

La **table** porte ce que le projet utilise maintenant. Le livre ouvert, sous les mots « Vault principal », est le vault principal ; la pile à côté, sous les mots « Vaults secondaires », ses vaults secondaires ; le livre rose est le vault familial. Le bord de la table porte le nom du projet.

Les **étagères** portent les autres vaults de l'ordinateur, selon leur dernière lecture ou écriture par le routeur : en bas, moins d'un mois ; au milieu, moins de six mois ; en haut, les archives. Un vault archivé n'est que peu utilisé : ses droits ne changent pas. Un livre posé sur la table n'est plus sur son étagère.

Chaque étagère porte **trois piles**, toujours dans le même ordre : écriture sans confirmation, écriture avec confirmation, lecture seule. Un vault qu'aucun projet n'utilise est en gris, dans la troisième. Une pile montre quatre livres au plus. S'il y en a davantage, elle en montre trois, puis « + 5 autres » par exemple : passez la souris dessus, et la pile s'agrandit avec tous ses livres ; si elle en a trop pour l'image, elle dit combien il en manque. Un clic la garde ouverte ; un clic ailleurs la referme.

Le **cervelet**, à l'arrière, porte ce que l'assistant fait de lui-même ou sait faire : les hooks, les skills et les plugins. Pour l'instant, le panneau ne règle que les hooks, dans les paramètres, onglet « Automatismes ».

- La **couleur** dit le droit de l'assistant : violet, écriture sans confirmation ; lilas, écriture avec confirmation ; bleu, lecture seule. Gris : droit inconnu ou aucun projet. Sur une étagère, c'est le droit le plus large que le vault a dans un autre projet.
- L'**étoile** marque vos favoris. Dès que vous en avez un, le bouton « Favoris » n'affiche plus qu'eux ; il n'existe pas dans un panneau étroit.
- L'**épaisseur** dit le nombre de pages.
- La **bulle**, à la souris ou au clavier, donne le nom, la description, le droit, le nombre de pages et la dernière lecture. Avec beaucoup de vaults, Claude la raccourcit, puis n'y laisse que le nom, pour que l'image ne soit pas trop lourde.

**La description**, c'est vous qui l'écrivez : le crayon, sur la tuile du vault, 200 caractères au plus. Elle vaut pour tous vos projets, et l'assistant peut la lire.

La **baguette magique**, à côté du champ, demande cette phrase à l'IA. Elle reçoit le nom du vault, le nom de 60 de ses pages au plus et le début de sa page d'accueil, sauf si cette page dépasse 500 000 caractères. Rien n'est envoyé à partir du premier passage de cette page qui parle d'un mot de passe ou d'une clé, et une page dont le nom en parle n'est pas citée ; évitez quand même d'en écrire dans un vault. Rien n'est enregistré sans votre clic sur « Enregistrer ». Dans Claude et Hermes, la phrase arrive dans le champ ; dans ChatGPT, elle arrive dans la discussion et vous la copiez. Chaque proposition compte dans l'utilisation de votre IA (abonnement ou paiement à l'usage). Le bouton n'apparaît pas pour un vault en pause, ou que l'on sait fermé ou vide ; si on ne le sait pas encore, le panneau le dit après votre clic ; dans ChatGPT et Hermes, il demande l'accord `allow-excerpt`. Dans Hermes, il n'apparaît pas pour un agent placé sur une autre machine. Dans Claude, une proposition compte comme une lecture du vault : elle peut le faire changer d'étagère.

Le routeur note les lectures depuis la version qui apporte cette bibliothèque : un vault jamais lu n'est rangé aux archives qu'après six mois d'observation. Il ne voit pas ce que vous ouvrez vous-même dans Obsidian. Il garde le nom du vault, la date et le nombre de lectures par jour, jamais vos questions ni les fichiers lus.

Dans un panneau étroit, il ne reste que la table et une petite tablette pour les vaults secondaires. Dans ChatGPT et Hermes, un vault étranger au projet n'est nommé que si vous avez donné l'accord `allow-linking` ; sinon c'est un livre sans nom. Dans Claude, un clic sur un livre ne fait rien : on passe par les onglets.

## Ce que chaque application peut faire

| Action | Claude | ChatGPT et Hermes |
|---|---|---|
| Changer un droit, mettre un vault en pause, le retirer | Oui | Oui, après `allow-actions` |
| Lier un vault | Oui | Oui, après `allow-linking` en plus |
| Savoir si un vault répond | À chaque lecture | Quand vous cliquez sur « Vérifier l’état » |
| Ouvrir un vault fermé de cet ordinateur | Oui, un seul ou tous | Oui, un à la fois |
| Couper le vault familial ici | Oui | Oui |
| Choisir le vault familial (le panneau propose de l'activer ici en même temps), ou l'activer ici | Oui | Non : le panneau dit où le faire |
| Activer ou couper un hook | Oui | Non : les hooks ne tournent que dans Claude |
| Créer, enregistrer ou retirer un vault du routeur | Oui, dans les paramètres, onglet « Administration » | Non : le panneau donne les étapes |

Pas encore disponible, dans aucune des trois : gérer les membres de la famille, lancer une action par une touche, et KivesHub. Le panneau le dit là où c'est utile.

## Claude Desktop

**Installer.** Le panneau est fourni avec le plugin. Si vous avez déjà le plugin, [mettez-le à jour](how-to-update.md). Sinon :

```
claude plugin marketplace add tboome33/obsidian-mcp-router
claude plugin install obsidian-router@obsidian-mcp-router-marketplace --scope user
```

Quittez complètement Claude, relancez-le, ouvrez votre projet, puis tapez `/vault-memory`. Le panneau ne s'affiche pas dans le terminal.

**Retirer.** Cette commande enlève tout le plugin : le panneau, le routeur et les skills.

```
claude plugin uninstall obsidian-router@obsidian-mcp-router-marketplace --keep-data
```

Sans `--keep-data`, les données du plugin partent aussi. Dans les deux cas, vos vaults et leurs notes ne sont pas touchés.

## Avant ChatGPT ou Hermes : autoriser un projet

Ces deux applications ne peuvent pas dire dans quel projet elles se trouvent. Vous en autorisez un, sur l'ordinateur où tourne le routeur, depuis le dossier d'un clone de ce dépôt (avec `npm install` lancé une fois) :

```
node scripts/panel-project.mjs allow --workspace <dossier absolu> --label "<nom affiché>"
```

La réponse donne l'identifiant du projet. À elle seule, cette commande permet seulement au panneau de **montrer** le projet. Chaque chose ci-dessous s'autorise à part, et seulement si vous la voulez :

| Commande | Ce qu'elle autorise |
|---|---|
| `allow-recent --project <identifiant> --vault <nom>` | Lire les noms, les emplacements et les dates des fichiers de ce vault : ceux que le routeur de cet ordinateur y a écrits, pour n'importe quel projet, **et toutes ses notes**, y compris celles de ses autres membres. Le panneau ne montre que les premiers |
| `allow-actions --project <identifiant> --app chatgpt` | Changer les réglages du projet depuis cette application, demander à ses vaults s'ils répondent, et ouvrir dans Obsidian ceux de cet ordinateur |
| `allow-linking --project <identifiant> --app chatgpt` | Voir le nom des autres vaults de cet ordinateur, pour en lier un |
| `allow-conventions --project <identifiant> --vault <nom>` | Voir les conventions de ce vault. Le panneau ne les montre et ne les change que si `allow-actions` est donné aussi. Une convention appartient au vault : un changement vaut pour tous les workspaces et tous les membres qui l'utilisent |
| `allow-excerpt --project <identifiant> --vault <nom>` | Faire proposer la description de ce vault par l'IA de l'application, si `allow-actions` est donné aussi. Quand vous cliquez sur le bouton, et seulement à ce moment, le nom du vault, le nom de 60 de ses pages au plus et le début de sa page d'accueil sont envoyés à cette IA. Les mots de passe et les clés reconnus sont masqués |

Pour Hermes, écrivez `--app hermes`. `allow-recent`, `allow-conventions` et `allow-excerpt` valent pour toutes les applications qui montrent ce projet. Les noms affichés peuvent parvenir au modèle de l'application.

## ChatGPT

**Installer.** Ajoutez à ChatGPT un serveur qui lance cette commande :

```
node <dossier du clone>/bin/obsidian-mcp-router.mjs --panel-project <identifiant> --panel-app chatgpt
```

Avec la ligne de commande Codex, qui partage ses serveurs avec la vue Codex de ChatGPT :

```
codex mcp add memory-panel -- node <dossier du clone>/bin/obsidian-mcp-router.mjs --panel-project <identifiant> --panel-app chatgpt
```

Redémarrez ChatGPT. Ouvrez « Gestion de la mémoire (Memory) » depuis la liste « Ouvrir » du volet latéral, dans la vue Codex. Un changement qui demande votre oui pose sa question dans la conversation : envoyez donc d'abord un premier message.

**Retirer.**

```
codex mcp remove memory-panel
node scripts/panel-project.mjs revoke --project <identifiant>
```

La première ligne enlève le serveur de ChatGPT, la seconde retire toutes les autorisations du projet, y compris pour Hermes. Pour arrêter seulement les changements faits depuis ChatGPT, utilisez `revoke-actions --project <identifiant> --app chatgpt` : la commande retire aussi le droit de lier un vault. Ce que le panneau peut lire reste autorisé, car cela se donne pour le projet, pas pour une application.

## Hermes Desktop

**Installer.** Écrivez le plugin du panneau dans le dossier `plugins` de l'agent qui doit le montrer :

```
node scripts/hermes-panel.mjs --project <identifiant> --to <dossier plugins d'Hermes>
```

Dans Hermes, ouvrez ensuite Hermes Market → Plugins, choisissez cet agent et activez le plugin. Relancez la commande après chaque mise à jour du routeur.

**Retirer.** Désactivez le plugin au même endroit, puis supprimez le dossier `obsidian-router-panel` que la commande a écrit. `node scripts/panel-project.mjs revoke --project <identifiant>` retire toutes les autorisations du projet, y compris pour ChatGPT.

## Si quelque chose semble anormal

- **« Non vérifié »** ne veut pas dire fermé. Dans ChatGPT et Hermes, le panneau demande aux vaults s'ils répondent seulement quand vous cliquez sur « Vérifier l’état », et seulement à ceux qui servent dans le projet. Les derniers fichiers viennent de ce que cet ordinateur a noté des écritures du routeur, sans contacter le vault. Lire les conventions, là où vous l'avez autorisé, contacte ce vault : s'il répond, il est ensuite affiché ouvert. Dans les trois applications, les conventions sont lues quand vous ouvrez leur page, pas à chaque actualisation : la page indique l'heure de cette lecture. Ouvrez-la de nouveau pour les relire. Si le vault était fermé quand vous avez ouvert la page, Claude les lit dès qu'il est de nouveau ouvert.
- **Un vault qui ne répond pas** n'est pas toujours fermé : Obsidian peut être ouvert avec son plugin désactivé.
- **Un droit qui ne se change pas** peut être fixé pour tout l'ordinateur. La tuile le dit.
- **« Ta demande n'a pas été appliquée »** : les réglages ont bougé depuis leur affichage. Regardez-les de nouveau, puis réessayez.
