# Suivi des feuilles de route (`roadmap-discipline`) — des roadmaps rangées dans le vault et tenues à jour

🇬🇧 [Read this page in English](roadmap-discipline.en.md)

> Avec cette convention, une roadmap demandée à Claude est créée dans le vault avec une forme fixe, et ses cases sont cochées dès que le travail correspondant est livré.

## Ce que fait la convention, et quand elle s'applique

Une **roadmap** est un plan découpé en phases, où chaque tâche est une case à cocher. Le problème habituel : le travail avance, mais personne ne coche les cases, et la roadmap finit par mentir sur l'état du projet.

La convention couvre trois moments.

**Quand vous demandez une roadmap.** Claude la crée **dans le vault** (votre dossier de notes), jamais seulement dans la conversation. Elle a un titre, une légende, des phases, des cases à cocher, et une section finale qui dit par quoi commencer.

**Quand un travail est livré.** Claude coche la case, ajoute une courte note (date, version), met à jour la date de la page et la section « par quoi continuer ».

**Avant d'annoncer « la phase est terminée ».** Claude relit la roadmap pour vérifier que toutes les cases de la phase sont bien cochées.

Une règle de lisibilité s'ajoute : **ne jamais barrer** le texte d'une tâche livrée. La case cochée suffit, et le texte reste lisible.

## Un exemple concret

**Avant.** L'import est livré mardi. La roadmap dit toujours :

```markdown
- [ ] Import des fichiers
- [ ] Export des fichiers
```

**Après.**

```markdown
- [x] Import des fichiers
  *Livré le 2026-12-16, version 1.4.0.*
- [ ] Export des fichiers
```

La phase n'est pas marquée « livrée », puisque l'export reste à faire.

## Avantages

- La roadmap dit l'état réel du projet, pour vous comme pour la prochaine session.
- Toutes les roadmaps du vault ont la même forme.
- L'historique reste lisible, sans texte barré.

## Inconvénients

- Chaque livraison demande plusieurs petites mises à jour : la case, la note, la date, la suite.
- La forme imposée est lourde pour un petit plan de trois lignes.

## Limites

- **Une case cochée n'est pas une preuve de livraison.** C'est une déclaration : elle vaut ce que vaut l'attention de celui qui la coche.
- Le modèle demande des mises à jour du journal en deux langues, français et anglais, sans tenir compte des langues déclarées par la convention [`languages`](languages.md).
- La convention ne dit pas précisément quel vault choisir quand plusieurs sont possibles ; dans le doute, Claude doit vous le demander.

## Ce que le router vérifie vraiment

**Rien.** Aucun automatisme du router ne relit une roadmap du vault, ne compare ses cases avec le travail réellement fait, ni ne retient l'annonce « phase terminée » tant que des cases restent vides.

Le router fournit seulement les outils pour lire et modifier la page. Créer la roadmap au bon endroit, cocher les cases et relire avant d'annoncer une fin de phase reposent entièrement sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **Conventions** du vault, **Suivi des feuilles de route**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `roadmap-discipline` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install roadmap-discipline` ou `/obsidian-router:conventions remove roadmap-discipline`.

Retirer la convention ne modifie pas les roadmaps déjà écrites.

Voir aussi : [la liste des conventions](README.md).
