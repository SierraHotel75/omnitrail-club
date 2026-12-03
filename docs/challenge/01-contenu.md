# Challenge de recrutement Vercel Paris #00 — contenu du site

Source : <https://paris-agent-stack-challenge-00.vercel.app/>
Récupération : 2026-12-03, page unique rendue côté serveur (HTML complet, aucun payload RSC nécessaire).
Langue du site : anglais. Le texte ci-dessous est reproduit **verbatim**, sans traduction.

---

## Texte intégral

### Métadonnées de la page

- `<title>` : « Paris Vercel Recruitment Challenge #00 »
- `meta description` : « Questions to think through and things to build with Vercel. Deadline December 17. »
- `og:type` : « website »
- En-tête du document : « Paris » — « Deadline December 17 »

### Page d'accueil (`/`)

# Paris Vercel Recruitment Challenge #00

Questions to think through and things to build with Vercel. Do the work, then email me or come find me at our next event.

**Deadline**
December 17

**Roles**
- Forward Deployed AI Engineer
- Solutions Architect
- Software Engineering

**Contact**
- [email retiré]
- Meet me at our next event

## Use a coding agent, but stay in control of the ship

You could give this whole list to a coding agent and it would crush it. Vercel is AI native, and an agent can do anything you can do in the dashboard. But then you would not understand the answers or think critically about them, and you would fail to show your expertise.

I strongly encourage you to install the Vercel plugin for your coding agent. It helps you build and operate faster, but you still need to understand what happens.

**Install the Vercel plugin**

```
npx plugins add vercel/vercel-plugin
```

## The challenge

### 01 — Build — Build your first agent with eve

eve makes it easy to build and deploy a production-ready agent. Find the shortest path to create one. Any of these will get you started.

- Take [Building agents with eve](https://vercel.com/academy/building-agents-with-eve), our free, short and sweet online course.
- [Create an agent in sixty seconds](https://vercel.com/new/agent), then figure it out from there.
- In the terminal, install the skills for eve, then start the dev process.

```
npx eve init
```

**Templates for inspiration**

- [Company Brain Agent](https://vercel.com/templates/eve/eve-company-brain-template) — A Slack agent that answers your team's business questions from your documented dbt models.
- [Software Factory](https://vercel.com/templates/eve/eve-software-factory) — An agent that turns issues into reviewed draft pull requests, from triage and planning to implementation.

### 02 — Think — Human in the loop with Vercel Workflows

Think of two use cases for the human-in-the-loop agentic pattern.

**Read**

- [Human-in-the-loop pattern](https://workflow-sdk.dev/cookbook/agent-patterns/human-in-the-loop)

### 03 — Think — Credentials brokering in Vercel Sandbox

What kinds of prompt injection attacks can you avoid with the credentials brokering feature of the Vercel Sandbox firewall?

**Read**

- [Credentials brokering in the Sandbox firewall](https://vercel.com/docs/sandbox/concepts/firewall#credentials-brokering)

### 04 — Think — Drives or persistent sandboxes

When would you use a Vercel drive instead of a persistent sandbox?

**Read**

- [Drives](https://vercel.com/docs/sandbox/concepts/drives)
- [Persistent sandboxes](https://vercel.com/docs/sandbox/concepts/persistent-sandboxes)

### 05 — Think — Our free and open source SDKs

Get familiar with each of them. What does each one let you do more easily?

**The SDKs**

- [Chat SDK](https://chat-sdk.dev)
- [AI SDK](https://ai-sdk.dev)
- [UI SDK](https://ui-sdk.dev/)
- [GitHub Tools, from Vercel Labs](https://github-tools.com/)

### 06 — Think — Vercel Schedules

Schedules lets agents create recurring or one-time cron jobs dynamically. Think of three use cases for it.

**Read**

- [Schedules](https://vercel.com/docs/schedules)

### 07 — Build — Warm up with a PR review agent

Build a PR review agent that runs the skill `thermo-nuclear-code-quality-review` whenever a PR is created.

**Read**

- [The skill, SKILL.md](https://github.com/cursor/plugins/blob/main/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md)
- [GitHub Tools](https://github-tools.com/) — You can use it to make this task easier.

### 08 — Explore — Mix modalities with AI Gateway

To build something cool, mix and match modalities. AI Gateway gives you text, image and video generation, realtime voice, speech to text, text to speech, embeddings, reranking and decisions through one API.

Turn on zero data retention, or ZDR, if you do not want providers to keep your prompts.

**Read**

- [Modalities](https://vercel.com/docs/ai-gateway/modalities)
- [Zero data retention](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) — Needs a Pro or Enterprise plan, or purchased AI Gateway credits.

### 09 — Build — Build something cool that you or somebody else is actually using.

This is the most important part.

## Going further

### 10 — Explore — Python on Vercel

Get familiar with what you can do with Python on Vercel.

**Read**

- [Python on Vercel is now generally available](https://vercel.com/blog/python-on-vercel-is-now-generally-available)

### 11 — Think — Durable harness or eve

What is the difference between the Vercel durable harness and Vercel eve?

**Read**

- [Making every harness durable](https://vercel.com/blog/making-every-harness-durable)

### 12 — Design — A skill optimization loop

Design a skill optimization loop using an AI SDK harness.

**Read**

- [AI SDK harnesses overview](https://ai-sdk.dev/docs/ai-sdk-harnesses/overview)

### 13 — Think — Daemons and queues

What is the difference between Vercel Daemons and Vercel Queues? How can you use them together?

**Read**

- [Daemons](https://vercel.com/docs/daemons)
- [Queues](https://vercel.com/docs/queues)

## When you are done, come talk to me

Email me at [email retiré] or come meet me at our next event. The deadline is December 17.

[Bouton] Email me
[Lien] See the next event

### Pied de page

Paris Vercel Recruitment Challenge #00

### Contenu du document `SKILL.md` lié (GitHub, `cursor/plugins`)

Le lien de la tâche 07 pointe vers un fichier de skill public. En-tête du fichier :

> name: thermo-nuclear-code-quality-review
> description: Run an extremely strict maintainability review for abstraction quality, giant files, and spaghetti-condition growth. Use for a thermo-nuclear code quality review, thermonuclear review, deep code quality audit, or especially harsh maintainability review.
> disable-model-invocation: true

Extraits structurants du corps (le fichier complet fait ~12,4 Ko) :

> Use this skill for an unusually strict review focused on implementation quality, maintainability, abstraction quality, and codebase health.
>
> Above all, this skill should push the reviewer to be **ambitious** about code structure. Do not merely identify local cleanup opportunities. Actively search for "code judo" moves: restructurings that preserve behavior while making the implementation dramatically simpler, smaller, more direct, and more elegant.

Règles non négociables listées dans le fichier :

> 0. **Be ambitious about structural simplification.**
> 1. **Do not let a PR push a file from under 1k lines to over 1k lines without a very strong reason.**
> 2. **Do not allow random spaghetti growth in existing code.**

---

## Consignes et contraintes extraites

### Échéance

- Deadline unique : « Deadline December 17 » et « The deadline is December 17. » — aucune année précisée sur la page.

### Rôles concernés

- « Forward Deployed AI Engineer »
- « Solutions Architect »
- « Software Engineering »

### Posture attendue

- L'usage d'un agent de code est explicitement autorisé : « You could give this whole list to a coding agent and it would crush it. »
- Mais la compréhension personnelle est obligatoire : « But then you would not understand the answers or think critically about them, and you would fail to show your expertise. »
- Plugin Vercel fortement recommandé : « I strongly encourage you to install the Vercel plugin for your coding agent. It helps you build and operate faster, but you still need to understand what happens. »
- Commande d'installation : `npx plugins add vercel/vercel-plugin`

### Livrables

- Livrable central, présenté comme le plus important : « Build something cool that you or somebody else is actually using. » / « This is the most important part. »
- Tâche 01 (Build) : « Build your first agent with eve » — « eve makes it easy to build and deploy a production-ready agent. Find the shortest path to create one. »
- Tâche 07 (Build) : « Build a PR review agent that runs the skill `thermo-nuclear-code-quality-review` whenever a PR is created. »
- Tâche 09 (Build) : « Build something cool that you or somebody else is actually using. »
- Tâches 02, 03, 04, 06, 11, 13 (Think) : réponses argumentées à des questions, sans format imposé.
- Tâche 05 (Think) : « Get familiar with each of them. What does each one let you do more easily? »
- Tâche 12 (Design) : « Design a skill optimization loop using an AI SDK harness. »
- Tâches 08 et 10 (Explore) : prise en main, aucun livrable explicite.

### Questions à traiter (verbatim)

- 02 : « Think of two use cases for the human-in-the-loop agentic pattern. »
- 03 : « What kinds of prompt injection attacks can you avoid with the credentials brokering feature of the Vercel Sandbox firewall? »
- 04 : « When would you use a Vercel drive instead of a persistent sandbox? »
- 06 : « Schedules lets agents create recurring or one-time cron jobs dynamically. Think of three use cases for it. »
- 11 : « What is the difference between the Vercel durable harness and Vercel eve? »
- 13 : « What is the difference between Vercel Daemons and Vercel Queues? How can you use them together? »

### Stack et outils imposés ou suggérés

- Écosystème Vercel imposé de fait : `eve`, Vercel Workflows, Vercel Sandbox, AI Gateway, Vercel Schedules, Vercel Daemons, Vercel Queues, Python on Vercel.
- SDK open source à connaître : « Chat SDK », « AI SDK », « UI SDK », « GitHub Tools, from Vercel Labs ».
- Contrainte technique ZDR : « Turn on zero data retention, or ZDR, if you do not want providers to keep your prompts. » et « Needs a Pro or Enterprise plan, or purchased AI Gateway credits. »
- Point de vigilance Sandbox : « What kinds of prompt injection attacks can you avoid with the credentials brokering feature of the Vercel Sandbox firewall? »

### Format de soumission

- Aucun formulaire, aucun dépôt, aucune URL de soumission : « Do the work, then email me or come find me at our next event. »
- Contact : « Email me at [email retiré] or come meet me at our next event. »
- Objet d'e-mail pré-rempli par le lien : « Paris Vercel Recruitment Challenge #00 » (`mailto:[email retiré]?subject=Paris%20Vercel%20Recruitment%20Challenge%20%2300`).
- Événement de remise : « Meet me at our next event » / « See the next event » → <https://luma.com/3br4reod>

### Critères d'évaluation

- Aucun barème chiffré, aucune grille, aucune pondération publiée.
- Seul critère explicite : « and you would fail to show your expertise » (montrer son expertise en comprenant les réponses).
- Priorité déclarée : « This is the most important part. » appliqué à la tâche 09 (construire quelque chose réellement utilisé).

---

## Liens

### Liens internes et routes testées

| URL | Type | Statut HTTP | Résumé |
|---|---|---|---|
| `/` | Page du challenge | 200 | Page unique contenant l'intégralité du contenu. |
| `#main` | Ancre interne (skip link) | n/a | « Skip to content ». |
| `/robots.txt` | Fichier technique | 404 | Absent. |
| `/sitemap.xml` | Fichier technique | 404 | Absent. |
| `/llms.txt` | Fichier technique | 404 | Absent. |
| `/llms-full.txt` | Fichier technique | 404 | Absent. |
| `/.well-known/` | Fichier technique | 404 | Absent. |
| `/api` | Route API | 404 | Absente. |
| `/rules` | Route supposée | 404 | Absente. |
| `/challenge` | Route supposée | 404 | Absente. |
| `/submit` | Route supposée | 404 | Absente. |
| `/faq` | Route supposée | 404 | Absente. |
| `/en`, `/fr`, `/apply`, `/careers`, `/jobs`, `/about`, `/event`, `/events`, `/signup`, `/register`, `/leaderboard`, `/resources`, `/docs`, `/terms`, `/privacy` | Routes supposées | 404 | Toutes absentes : pas de version localisée ni de pages annexes. |
| `/opengraph-image` | Image OG | 200 | Image de partage 1200×630. |
| `/icon.svg` | Favicon | 200 | Icône SVG du site. |

### Liens externes

| URL | Type | Statut HTTP | Résumé |
|---|---|---|---|
| `mailto:[email retiré]?subject=Paris%20Vercel%20Recruitment%20Challenge%20%2300` | Contact e-mail | n/a | Adresse du recruteur (Rémi Connesson, Vercel) avec objet pré-rempli ; seul canal de soumission écrit. |
| <https://luma.com/3br4reod> | Événement Luma | 200 | « What happens when agents run every layer of the company? » chez Corgi Paris, le 2 décembre 2026 à 17:00 UTC. Événement co-organisé avec Vercel et Dust sur les « agentic factories » en production. |
| <https://vercel.com/academy/building-agents-with-eve> | Cours / doc | 200 | Cours en ligne gratuit « Building agents with eve » pour apprendre à créer et déployer un agent avec eve. |
| <https://vercel.com/new/agent> | Outil de création | 200 | Modèle de démarrage « Create an agent in sixty seconds » pour générer un agent Vercel en une étape. |
| <https://vercel.com/templates/eve/eve-company-brain-template> | Template | 200 | « Company Brain Agent » : agent Slack qui répond aux questions métier à partir de modèles dbt documentés. |
| <https://vercel.com/templates/eve/eve-software-factory> | Template | 200 | « Software Factory » : agent qui transforme des issues en pull requests draft relues, du triage à l'implémentation. |
| <https://workflow-sdk.dev/cookbook/agent-patterns/human-in-the-loop> | Doc / cookbook | 200 | Recette « Human-in-the-loop » : mettre en pause un WorkflowAgent pour approbation humaine avant l'exécution d'un outil à conséquence. |
| <https://vercel.com/docs/sandbox/concepts/firewall#credentials-brokering> | Doc | 200 | Section « Credentials brokering » du firewall Vercel Sandbox : injection d'identifiants sans les exposer à l'agent. |
| <https://vercel.com/docs/sandbox/concepts/drives> | Doc | 200 | Concept des « drives » Vercel : stockage persistant attaché aux sandboxes. |
| <https://vercel.com/docs/sandbox/concepts/persistent-sandboxes> | Doc | 200 | Concept des sandboxes persistantes : environnements qui conservent leur état entre exécutions. |
| <https://chat-sdk.dev> | SDK | 200 | SDK TypeScript unifié pour bots de chat : handlers typés, cartes JSX, support multi-plateformes, par Vercel. |
| <https://ai-sdk.dev> | SDK | 200 | SDK TypeScript unifié pour apps IA : streaming moderne, fallbacks, support multi-modèles, par Vercel. |
| <https://ui-sdk.dev/> | SDK | 200 | Bibliothèque de comportements permettant aux agents de construire et piloter des interfaces utilisateur. |
| <https://github-tools.com/> | Outil / SDK | 200 | 97 opérations GitHub typées (PR, issues, Actions, releases, alertes sécurité) ; presets par métier et écritures soumises à validation humaine. |
| <https://vercel.com/docs/schedules> | Doc | 200 | « Vercel Schedules » : création dynamique de cron jobs récurrents ou ponctuels par des agents. |
| <https://github.com/cursor/plugins/blob/main/cursor-team-kit/skills/thermo-nuclear-code-quality-review/SKILL.md> | Fichier de skill (GitHub) | 200 | Skill `thermo-nuclear-code-quality-review` : revue de maintenabilité très stricte (qualité d'abstraction, fichiers géants, spaghetti conditionnel). Dépôt `cursor/plugins`, collection de plugins officiels Cursor. |
| <https://vercel.com/docs/ai-gateway/modalities> | Doc | 200 | Modalities d'AI Gateway : texte, image, vidéo, voix temps réel, STT, TTS, embeddings, reranking, decisions via une API unique. |
| <https://vercel.com/docs/ai-gateway/security-and-compliance/zdr> | Doc | 200 | Zero Data Retention (ZDR) : les fournisseurs ne conservent pas les prompts. Nécessite un plan Pro/Enterprise ou des crédits AI Gateway achetés. |
| <https://vercel.com/blog/python-on-vercel-is-now-generally-available> | Blog | 200 | Annonce de la disponibilité générale de Python sur Vercel. |
| <https://vercel.com/blog/making-every-harness-durable> | Blog | 200 | Article sur le « durable harness » Vercel et sa différence avec eve. |
| <https://ai-sdk.dev/docs/ai-sdk-harnesses/overview> | Doc | 200 | Vue d'ensemble des « AI SDK harnesses », briques pour exécuter et évaluer des agents. |
| <https://vercel.com/docs/daemons> | Doc | 200 | Documentation des « Vercel Daemons » (processus longs) et de leur usage. |
| <https://vercel.com/docs/queues> | Doc | 200 | Documentation des « Vercel Queues » (files de messages) et de leur usage. |

---

## Zones d'ombre

- **Année de la deadline absente.** La page indique seulement « December 17 ». Le site ayant été capturé le 3 décembre 2026 et l'événement Luma étant daté du 2 décembre 2026, l'échéance la plus plausible est le 17 décembre 2026, mais rien ne le confirme explicitement.
- **Aucun format de rendu défini.** Ni nombre de pages, ni durée de réponse, ni format écrit/oral pour les tâches « Think » et « Design ». Seul le canal (e-mail ou événement) est précisé.
- **Aucun critère d'évaluation formalisé.** Pas de grille, pas de pondération, pas de niveau attendu par rôle (les trois rôles listés partagent la même liste de tâches).
- **Pas de dépôt de code ni de lien de soumission.** Aucune URL de formulaire, de repo à remplir ou de plateforme de rendu ; tout passe par e-mail ou en personne.
- **Périmètre des tâches flou.** La différence entre « The challenge » (01–09) et « Going further » (10–13) n'est pas expliquée : on ne sait pas si les tâches 10–13 sont optionnelles ou attendues.
- **Tâche 09 non spécifiée.** « Build something cool » ne fixe ni domaine, ni stack précise, ni preuve d'usage attendue (« actually using » n'est pas défini).
- **Tâche 07 sans détail d'implémentation.** Le déclencheur (« whenever a PR is created ») est donné, mais ni la forge cible, ni le mode d'exécution (Action GitHub, agent, webhook) ne sont précisés.
- **Aucune information sur le traitement des données personnelles** (pas de page privacy/terms, `/privacy` et `/terms` en 404), alors qu'une candidature implique l'envoi d'un e-mail.
- **Événement « next event » déjà passé.** Le lien Luma pointe vers un événement du 2 décembre 2026, soit la veille de la capture : « come find me at our next event » n'a donc plus de prochaine occurrence publique identifiable.
- **Pas de version française** du site (`/fr` en 404) alors que le challenge est explicitement parisien.
- **Aucun fichier `robots.txt`, `sitemap.xml` ou `llms.txt`** : pas d'indication d'indexation ni de contenu additionnel pour agents.
