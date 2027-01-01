# Vérifier le vault au démarrage (`default-vault-health-check`) — vérifier que le vault répond avant d'y écrire

🇬🇧 [Read this page in English](default-vault-health-check.en.md)

> Avec cette convention, Claude vérifie au début de la session que le vault par défaut est ouvert et joignable ; s'il ne l'est pas, il vous le dit en clair et vous donne un lien pour l'ouvrir.

## Ce que fait la convention, et quand elle s'applique

Le router parle à un vault (votre dossier de notes) à travers Obsidian : si Obsidian est fermé, le vault ne répond pas. Sans cette convention, vous le découvrez au pire moment : vous demandez une note, et vous recevez une erreur réseau incompréhensible.

Cette convention demande à Claude de poser la question au router **avant** la première lecture ou écriture : « le vault par défaut répond-il ? ». Le **vault par défaut** est celui que la session utilise quand vous n'en nommez aucun.

- S'il répond, Claude ne dit rien et continue.
- S'il ne répond pas, Claude explique la situation en langage courant, propose un lien qui ouvre Obsidian sur ce vault, et attend.

La convention demande aussi, quand un appel au router échoue en cours de session, de **ne pas contourner** le problème en modifiant directement les fichiers du vault sur le disque.

## Un exemple concret

**Avant.** Vous écrivez « crée une note sur la réunion ». Claude tente l'écriture, et la réponse est : `ECONNREFUSED 127.0.0.1:27124`.

**Après.** Dès le début de la session, Claude écrit : « Le vault Robert n'est pas joignable. Obsidian est probablement fermé. Cliquez ici pour l'ouvrir, ou dites-moi d'utiliser un autre vault. » Vous ouvrez Obsidian, et le travail reprend.

## Avantages

- Le problème est annoncé tôt, avec des mots clairs et une action à faire.
- Claude ne tente pas d'écriture vouée à l'échec.
- Les fichiers du vault ne sont pas modifiés en dehors d'Obsidian, ce qui évite des notes abîmées.

## Inconvénients

- Une vérification de plus à chaque début de session.
- Un message d'alerte peut interrompre un travail qui n'avait pas besoin du vault.
- La section est longue à lire pour Claude.

## Limites

- La convention regarde le vault **par défaut**. Si vous travaillez sur un autre vault, que vous avez nommé vous-même, son état à lui n'est pas couvert par cette vérification.
- « Ne répond pas » a plusieurs causes possibles : Obsidian fermé, extension désactivée, clé d'accès refusée. Le lien « ouvrir Obsidian » ne répare que la première.
- La vérification est faite une fois. Si Obsidian se ferme ensuite, l'alerte ne revient pas d'elle-même.

## Ce que le router vérifie vraiment

Le router **fournit l'information** : quand Claude lui demande la liste des vaults, la réponse dit si le vault par défaut répond, et donne le lien pour l'ouvrir.

Le router **n'oblige pas** Claude à poser la question, ni à vous prévenir. Aucun de ses automatismes ne se déclenche avant un appel d'outil, donc rien ne peut retenir une écriture tant que la vérification n'a pas eu lieu. Si le vault est fermé, l'écriture échoue simplement, avec l'erreur réseau d'origine.

Le fait de prévenir tôt et en clair repose donc entièrement sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Vérifier le vault au démarrage**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `default-vault-health-check` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install default-vault-health-check` ou `/obsidian-router:conventions remove default-vault-health-check`.

Voir aussi : [la liste des conventions](README.md).
