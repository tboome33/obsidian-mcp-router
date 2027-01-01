# Chemins sans confusion (`path-disambiguation`) — ne pas confondre le dossier du projet et celui du vault

🇬🇧 [Read this page in English](path-disambiguation.en.md)

> Avec cette convention, avant d'écrire l'emplacement d'un fichier, Claude se demande d'abord si ce fichier appartient au projet ou au vault, et préfère donner un lien plutôt qu'un emplacement deviné.

## Ce que fait la convention, et quand elle s'applique

Il arrive souvent qu'un projet et son vault (le dossier de notes Obsidian associé) portent **le même nom**, dans deux endroits différents du disque. Le piège : Claude prend le dossier du projet et lui colle un sous-dossier qui n'existe que dans le vault. Le résultat ressemble à un emplacement valable, mais ne mène nulle part.

La convention s'applique quand la session travaille dans un projet **lié** à un vault. Elle demande à Claude, avant d'écrire un emplacement complet :

1. de décider à qui appartient le fichier : au vault, ou au projet ;
2. de partir de la bonne racine, celle que le router indique pour le vault ;
3. dans le doute, de ne pas écrire d'emplacement du tout, et de donner à la place un **wikilink** (le lien d'Obsidian, entre doubles crochets) ou un lien cliquable qui ouvre la note.

## Un exemple concret

Le projet est dans `D:\Code\Atelier`, le vault dans `D:\Notes\Atelier`.

**Avant.** Claude écrit : « la note est dans `D:\Code\Atelier\wiki\Stack\serveur.md` ». Ce fichier n'existe pas : le dossier `wiki` n'est que dans le vault.

**Après.** Claude écrit : « la note est ici : [[serveur]] », ou donne le lien cliquable renvoyé par le router. S'il faut vraiment l'emplacement, il part de la racine du vault : `D:\Notes\Atelier\wiki\Stack\serveur.md`.

## Avantages

- Moins de liens cassés dans les réponses.
- Un wikilink continue de fonctionner quand la note est déplacée ou renommée.
- La règle tient en trois questions simples.

## Inconvénients

- Un lien remplace parfois l'emplacement exact que vous auriez voulu copier.
- Une vérification de plus avant chaque mention de fichier.

## Limites

- Si deux notes du vault portent le même nom, un wikilink ne dit pas laquelle est visée. La convention ne règle pas ce cas.
- Le router ne peut pas toujours fournir un lien cliquable ; il arrive qu'il n'en renvoie aucun.
- La convention ne sert à rien quand la session est ouverte directement dans le vault : il n'y a alors qu'une seule racine.

## Ce que le router vérifie vraiment

Le router n'empêche pas Claude d'écrire un mauvais emplacement. Deux automatismes aident, et **les deux sont au choix, désactivés par défaut**. Ce sont des **hooks** : de petits programmes que Claude Code lance tout seul à des moments précis, et que vous activez projet par projet dans le panneau des vaults.

- `wiki-query-first-nudge` ajoute à chaque message, dans un projet lié à un vault, un rappel qui contient les **deux vraies racines** (celle du projet et celle du vault) et l'exemple « faux / juste ». C'est un rappel, pas un contrôle : il ne relit pas la réponse. Il se tait sur les messages très courts, les commandes qui commencent par `/` et les réponses du type « oui » ou « merci ».
- `vault-link-linter` relit la réponse à la fin et la refuse si elle contient certains liens vers le vault qui ne sont pas cliquables.

Si aucun des deux n'est activé, la règle repose entièrement sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Chemins sans confusion**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `path-disambiguation` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install path-disambiguation` ou `/obsidian-router:conventions remove path-disambiguation`.

Les hooks se règlent à part, dans la section **Hooks de ce workspace** du même onglet.

Voir aussi : [la liste des conventions](README.md).
