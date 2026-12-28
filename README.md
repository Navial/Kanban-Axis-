# Kanban Axis

Tableau Kanban partagé : https://navial.github.io/Kanban-Axis-/

L'application est statique et hébergée sur GitHub Pages. Les tâches sont enregistrées dans `board.json`, dans le dépôt privé `Kanban-Axis-DB`. Ce dépôt-ci est public : ne jamais y mettre de tâche ni de jeton.

## Se connecter

La page demande un jeton GitHub, conservé dans le navigateur.

- **Propriétaire du dépôt** : jeton « fine-grained », limité à `Kanban-Axis-DB`, avec « Contents : read and write ».
- **Collègue invité** : jeton classique avec `repo` et `read:org`. GitHub ne permet pas aux collaborateurs invités d'utiliser un jeton « fine-grained ». Un jeton classique donne accès à tous les dépôts de la personne : mettre une date d'expiration.

## Ajouter un collègue

Dépôt `Kanban-Axis-DB` → Settings → Collaborators → Add people. Une fois l'invitation acceptée, la personne apparaît dans la liste des responsables.

## Développer

```
npx serve .     # ouvrir l'application en local
node --test     # tester la logique du tableau
```
