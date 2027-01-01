# Validité dans le temps (`temporal-validity`) — dire de quand à quand une page s'applique

🇬🇧 [Read this page in English](temporal-validity.en.md)

> Avec cette convention, une page peut déclarer le premier et le dernier jour où ce qu'elle décrit s'applique, pour qu'une règle périmée ne soit pas prise pour une règle en vigueur.

## Ce que fait la convention, et quand elle s'applique

Certaines connaissances ne sont vraies qu'un temps : un taux de TVA, un tarif, une clause de contrat. Sans indication, une page qui décrit le tarif de l'an dernier ressemble exactement à celle qui décrit le tarif actuel.

La convention ajoute deux champs **facultatifs** dans l'en-tête de la page (le **frontmatter**, le bloc de réglages placé en haut du fichier) :

```yaml
valid_from: 2026-01-01      # premier jour où la page s'applique, inclus
valid_through: 2026-12-31   # dernier jour où elle s'applique, inclus
```

Les règles sont simples : les deux champs sont indépendants (on peut n'en mettre qu'un) ; les deux jours sont **inclus** ; la date s'écrit année-mois-jour, et le jour doit exister.

À une date donnée, une page qui déclare une période est dans l'un de ces quatre états : **pas encore en vigueur**, **en vigueur**, **plus en vigueur**, ou **illisible** (la date est mal écrite). Une page sans période n'a aucun état.

Rien n'est jamais caché à cause de son état : une règle abrogée reste une connaissance utile. Et on ne met une période **que si la source donne elle-même les dates** : il ne faut pas en inventer.

## Un exemple concret

**Avant.** Deux pages « Tarif d'abonnement », l'une de 2025, l'autre de 2026. Une recherche renvoie les deux, sans distinction.

**Après.** La page 2025 porte `valid_through: 2025-12-31`. Le 31 décembre 2025, elle est encore « en vigueur ». Le 1er janvier 2026, elle devient « plus en vigueur » : elle reste trouvable, mais elle est annoncée comme historique.

## Avantages

- Une règle ancienne reste consultable sans passer pour actuelle.
- Une date mal écrite est signalée, au lieu de rendre silencieusement la page permanente.
- La convention est facultative page par page : elle ne coûte rien là où elle ne sert pas.

## Inconvénients

- Il faut penser à mettre les dates au moment d'écrire la page.
- Une page ne peut déclarer qu'**une seule** période ; une règle qui s'applique sur deux périodes séparées ne s'exprime pas.

## Limites

- Aucun contrôle ne peut signaler une page qui **devrait** porter une période et n'en a pas : rien ne sait qu'une page est réglementaire.
- Le contrôle vérifie que les dates sont lisibles et cohérentes, pas qu'elles sont **justes** par rapport à la source.
- « Aujourd'hui » est compté en temps universel (UTC), ce qui peut décaler le changement d'état de quelques heures par rapport à votre fuseau.
- Seule la recherche par le sens annote l'état des pages. La recherche de texte simple ne le fait pas.

## Ce que le router vérifie vraiment

Ici, le router fait un vrai travail, par programme.

- **Dans la recherche par le sens.** Chaque résultat qui déclare une période est accompagné de son état. Les résultats ne sont filtrés par état que si la demande le précise.
- **À la demande.** La commande `/obsidian-router:wiki-lint` (une vérification d'ensemble du wiki) contient une étape, nommée *Check R*, qui s'appuie sur un programme du router. Elle signale une période écrite à l'envers, une date illisible, une page pas encore en vigueur et une page qui n'est plus en vigueur. Elle ne corrige rien d'elle-même.

En revanche, **le router ne contrôle rien au moment où la page est écrite**, et il ne peut pas vérifier qu'une date vient bien de la source. Mettre une période quand il le faut, et seulement quand la source la donne, repose sur Claude, qui suit la consigne.

## Installer ou retirer

**Depuis « Gestion de la mémoire »** (le nouveau panneau, absent de la version 0.141.1 et des précédentes) : bouton **⚙ Conventions** du vault, **Validité dans le temps**.

**Depuis le panneau des vaults** : onglet **Configuration**, section **Conventions**. Cochez `temporal-validity` pour l'installer, décochez-la pour la retirer, puis cliquez sur **Enregistrer**. Rien n'est écrit avant ce clic. Avant un retrait, le router fait une copie de sauvegarde du fichier de conventions, à côté de lui.

**Depuis la conversation** : `/obsidian-router:conventions install temporal-validity` ou `/obsidian-router:conventions remove temporal-validity`.

Retirer la convention ne retire pas les dates déjà écrites, et la recherche continue de les lire.

Voir aussi : [la liste des conventions](README.md).
