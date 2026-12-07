---
description: Procédure pas à pas pour préparer, ajuster puis publier une sortie de club.
---

# Préparer une sortie de club

1. **Gare** — Appelle `find_station` avec le nom donné par l'organisateur.
   - Un seul candidat : utilise-le.
   - Plusieurs candidats : liste-les par nom (jamais l'identifiant) et demande lequel choisir.
   - Aucun candidat : demande un nom de gare ou de ville plus précis.

2. **Date et heure** — Demande la date et l'heure de départ si elles manquent. Format local Europe/Paris (`AAAA-MM-JJTHH:mm`).

3. **Boucles** — Demande la distance de la boucle principale (22 km par défaut, partagée par easy, intermédiaire et fast) et celle de la boucle découverte (12 km par défaut). Chaque boucle va de 3 à 60 km ; tout le monde part ensemble et se retrouve à l'arrivée.

4. **Plan** — Appelle `plan_outing` avec l'identifiant, le nom et les coordonnées de la gare, la date et `loopsKm` (`{ main, discovery }`). Présente le champ `message` tel quel.

5. **Ajustements** — Si l'organisateur veut une autre distance, une autre date ou un autre départ, rappelle `plan_outing` avec les nouvelles valeurs. Ne modifie jamais le plan à la main.

6. **Trains** — Si on demande comment venir, ou pour confirmer le départ, appelle `check_transit` avec l'identifiant de la gare et l'heure d'arrivée souhaitée (départ de la sortie moins 30 minutes).
   - Pour le retour, ajoute `returnAfter` = l'heure de fin (`finishTime`) du groupe le plus lent + 15 minutes : tout le monde se retrouve avant de repartir. Le résultat `returns` liste les prochains trains directs.
   - Utilise `boardings` pour dire où monter : la gare de départ d'abord, puis les arrêts intermédiaires avec leur heure.
   - Les quais ne figurent pas dans les horaires statiques : dis « quai affiché en gare ».

7. **Pacers** — Quand l'organisateur valide le plan, propose `ask_pacers` avec le `planId` avant de publier : le bot demande aux pacers disponibles du jour de valider, et `pacer_status` fait le point sur les réponses. Ne relance pas les pacers toi-même.

8. **Publication** — Quand l'organisateur valide le plan, propose `publish_outing` avec le `planId` du dernier plan. Attends son accord explicite avant de publier.
