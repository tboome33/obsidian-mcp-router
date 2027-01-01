# Chercher avant de répondre (`wiki-query-first`) — chercher dans le wiki avant de répondre

🇬🇧 [Read this page in English](wiki-query-first.en.md)

> Avec cette convention, quand vous posez une question de fond, Claude commence par regarder ce que le wiki contient déjà, puis répond en citant les notes trouvées.

## Ce que fait la convention, et quand elle s'applique

Un vault (votre dossier de notes Obsidian) contient souvent déjà la réponse : une décision prise il y a trois mois, une procédure écrite, un compte rendu. Sans consigne, Claude répond de mémoire générale, et peut contredire ce que vous aviez décidé.

La convention s'applique dans une session ouverte dans un vault, ou dans un projet lié à un vault. Pour toute **question de fond**, Claude doit, avant de répondre :

1. lire le **catalogue** du vault, la page qui liste ce qui existe ;
2. ouvrir les pages qui semblent utiles ;
3. si besoin, lancer une **recherche par le sens**, qui trouve les notes proches du sujet même sans les mêmes mots ;
4. citer dans sa réponse les notes sur lesquelles il s'appuie, avec un lien.

Elle ne s'applique pas aux réponses courtes (« oui », « merci », « continue »), aux commandes qui commencent par `/`, ni quand vous dites « réponds sans chercher dans le vault ».

## Un exemple concret

**Avant.** Vous demandez : « pourquoi a-t-on choisi SQLite ? ». Claude répond par les avantages généraux de SQLite. Ce n'est pas la raison que vous aviez retenue.

**Après.** Claude lit le catalogue, ouvre la page de décision « Base de données : SQLite », et répond : « D'après cette note, PostgreSQL a été écarté parce que l'application tourne sans serveur », avec le lien vers la note.

## Avantages

- Les réponses s'appuient sur vos décisions, pas sur des généralités.
- Le travail déjà fait n'est pas refait.
- Les liens vous permettent de vérifier la source en un clic.

## Inconvénients

- Chaque question de fond coûte quelques lectures de plus, donc un peu de temps.
- La section est la plus longue des quatorze : elle occupe de la place dans ce que Claude lit à chaque session.
- Si le catalogue du vault n'est pas à jour, Claude peut conclure à tort qu'une note n'existe pas.

## Limites

- Ce qui compte comme « question de fond » est une appréciation de Claude.
- Le catalogue est une carte, pas toujours une liste complète ; une page peut exister sans y figurer.
- Trouver une note ne garantit pas de bien la lire, ni qu'elle est encore d'actualité.

## Ce que le router vérifie vraiment

Un automatisme existe, et il est **au choix, désactivé par défaut**. C'est un **hook** : un petit programme que Claude Code lance tout seul à des moments précis, et que vous activez projet par projet dans le panneau des vaults.

Ce hook, `wiki-query-first-nudge`, ajoute un **rappel** à chacun de vos messages : « cherche dans le wiki avant de répondre », avec le nom du vault concerné. Il se tait sur les messages de moins de vingt caractères, sur les commandes qui commencent par `/`, et sur les réponses du type « oui » ou « merci ».

C'est un rappel, **pas un contrôle** : le hook ne regarde pas si Claude a vraiment cherché, et il ne retient aucune réponse.

Le router applique en revanche une vraie règle sur un point voisin : dans un projet lié à un vault, une recherche dans **tous** les vaults à la fois est refusée tant que vous ne l'avez pas autorisée.

Si le hook n'est pas activé, la règle repose entièrement sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Chercher avant de répondre**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `wiki-query-first` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install wiki-query-first` ou `/obsidian-router:conventions remove wiki-query-first`.

Le hook se règle à part, dans la section **Hooks de ce workspace** du même onglet.

Voir aussi : [la liste des conventions](README.md).
