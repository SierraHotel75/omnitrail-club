---
description: Procédure pas à pas pour préparer, ajuster puis publier une sortie de club.
---

# Préparer une sortie de club

1. **Gare** — Appelle `find_station` avec le nom donné par l'organisateur.
   - Un seul candidat : utilise-le.
   - Plusieurs candidats : liste-les (nom + id) et demande lequel choisir.
   - Aucun candidat : demande un nom de gare ou de ville plus précis.

2. **Date et heure** — Demande la date et l'heure de départ si elles manquent. Format local Europe/Paris (`AAAA-MM-JJTHH:mm`).

3. **Distances** — Demande la distance de chaque groupe souhaité (`easy`, `intermediate`, `fast`), entre 3 et 60 km. Un groupe peut être omis.

4. **Plan** — Appelle `plan_outing` avec l'identifiant, le nom et les coordonnées de la gare, la date et les distances. Présente le champ `message` tel quel.

5. **Ajustements** — Si l'organisateur veut une autre distance, une autre date ou un autre départ, rappelle `plan_outing` avec les nouvelles valeurs. Ne modifie jamais le plan à la main.

6. **Trains** — Si on demande comment venir, ou pour confirmer le départ, appelle `check_transit` avec l'identifiant de la gare et l'heure d'arrivée souhaitée (départ de la sortie moins 30 minutes).

7. **Publication** — Quand l'organisateur valide le plan, propose `publish_outing` avec le `planId` du dernier plan. Attends son accord explicite avant de publier.
