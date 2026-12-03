# Analyse technique — Paris Vercel Recruitment Challenge #00

- Cible : `https://paris-agent-stack-challenge-00.vercel.app/`
- Date d'analyse : 2026-12-03
- Méthode : `curl.exe` (PowerShell), lecture statique des bundles. **Aucun POST, aucun payload, aucun brute force.** ~45 requêtes au total (assets compris).
- Fichiers bruts : `docs/challenge/raw/` (HTML, JS, CSS, SVG, PNG) — jamais exécutés.

**Verdict en une ligne : le site est une page statique Next.js entièrement prérendue, sans API, sans formulaire, sans flag ni easter egg. Il n'y a rien de « caché » à trouver au sens CTF ; les seuls indices non visibles sont des métadonnées de build et l'instrumentation analytics.**

---

## Stack détectée

| Élément | Valeur | Preuve |
|---|---|---|
| Framework | **Next.js 16.4.6**, App Router (`appDir:!0`) | `window.next={version:"16.4.6",appDir:!0}` dans `raw/25m2t6thqncct.js` |
| Bundler | **Turbopack** | `(globalThis["TURBOPACK"]||(globalThis["TURBOPACK"]=[])).push(...)` + `raw/turbopack-3h_ctkfaeun7f.js` |
| React | **19.2.4** (react + react-dom) | chemin pnpm ci-dessous |
| Gestionnaire de paquets | **pnpm** (store `.pnpm`) | idem |
| Autres deps révélées | `@babel/core@7.29.7`, `@types/node@24.10.4` | idem |
| Hébergement | **Vercel**, région `cdg1` (Paris) | `Server: Vercel`, `X-Vercel-Id: cdg1::...` |
| Rendu | **Statique prérendu + ISR 300 s** | `X-Nextjs-Prerender: 1`, `X-Nextjs-Stale-Time: 300` |
| Analytics | **Vercel Web Analytics** (events custom) | `raw/3ajcw6vj7491p.js`, `raw/2yx0oj9rv_wux.js` |
| CSS | Design system maison « VBG » (bundle `vercel-brand.css`, 108 893 o) | `/* vbg-bundle:start */` |
| Backend / DB | **aucun** — pas de route handler, pas de server action | aucun `/api/` dans les bundles |

Aucun `meta name="generator"`. Aucun `__NEXT_DATA__` (c'est de l'App Router : payload RSC `self.__next_f.push([...])`).
Pas de `buildId` exposé ; les assets sont sous `/_next/static/immutable/` (chemins immuables Turbopack, sans hash de build).

---

## En-têtes

### `GET /` → `HTTP/1.1 200 OK`

```
Accept-Ranges: bytes
Access-Control-Allow-Origin: *
Age: 1177522
Cache-Control: public, max-age=0, must-revalidate
Content-Disposition: inline
Content-Length: 59647
Content-Type: text/html; charset=utf-8
Etag: "b1f119755a8a7b8dd4bfca6c748e2bdd"
Permissions-Policy: camera=(), microphone=(), geolocation=()
Referrer-Policy: strict-origin-when-cross-origin
Server: Vercel
Strict-Transport-Security: max-age=63072000
Vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
X-Content-Type-Options: nosniff
X-Matched-Path: /
X-Nextjs-Prerender: 1
X-Nextjs-Stale-Time: 300
X-Vercel-Cache: HIT
X-Vercel-Id: cdg1::zx28h-1796270209437-e0b59197d3c4
```

### `OPTIONS /` → `HTTP/1.1 204 No Content`

```
Access-Control-Allow-Methods: OPTIONS, GET, HEAD
Access-Control-Allow-Origin: *
X-Vercel-Cache: PRERENDER
X-Matched-Path: /
```

### `GET` sur une route inexistante → `404 Not Found`

```
Content-Type: text/html; charset=utf-8
X-Matched-Path: /404
X-Vercel-Cache: HIT
```

### Absences notables (toutes vérifiées)

- **Pas de `x-powered-by`** (Next.js n'en émet pas par défaut).
- **Pas de `Content-Security-Policy`** — seul point faible réel côté durcissement.
- **Aucun cookie** (`Set-Cookie` absent, aucune session).
- **Aucun header `Link:`** (pas de preload/preconnect caché).
- **Pas de `X-Robots-Tag`** sur la page ; le `noindex` n'apparaît que dans le HTML de la 404.
- `Access-Control-Allow-Origin: *` : CORS ouvert, mais il n'y a **aucune API** derrière, donc sans impact.

---

## Indices cachés trouvés

Il n'y a **ni flag, ni secret, ni token, ni étape secrète**. Ce qui suit est l'intégralité de ce qui n'est pas visible à l'œil nu.

### 1. Fuite du chemin de build et des versions exactes (le seul vrai « leak »)

Dans `raw/3il_s39e4fe-l.js` :

```
/ROOT/node_modules/.pnpm/next@16.4.6_@babel+core@7.29.7_@types+node@24.10.4_react-dom@19.2.4_react@19.2.4__react@19.2.4/node_modules/next/dist/compiled/process/
```

Révèle : racine de build `/ROOT`, pnpm, Next 16.4.6, React/React-DOM 19.2.4, `@babel/core` 7.29.7, `@types/node` 24.10.4. Rien d'exploitable, mais c'est de l'empreinte de supply chain.

### 2. ID de déploiement Vercel

`raw/index.html`, ligne 1 :

```html
<html data-dpl-id="dpl_EsuwrNZfV9gmbFCHxp1Ci6u4EUtG" lang="en" ...>
```

Identifiant de déploiement immuable (`dpl_...`). Utile seulement pour corréler un déploiement, pas pour y accéder.

### 3. Instrumentation analytics — la carte du site et ce qui est mesuré

Le composant `ChallengeAnalytics` (`raw/2yx0oj9rv_wux.js`) émet des events custom Vercel :

```js
("section_viewed",{section:e})
("reached_bottom",{seconds:...})
("scroll_depth",{percent:e})        // paliers [25,50,75]
("time_on_page",{seconds:w})        // paliers [30,120,300]
("contact_clicked",{method:r,section:o})
("link_clicked",{label:...,section:...})
("command_copied",{command:e,section:n})
```

Les identifiants de sections (`data-track-view`), invisibles dans le rendu, donnent la structure exacte voulue par le recruteur :

`opening`, `ground-rules`, `01-eve-first-agent`, `02-workflows-human-in-the-loop`, `03-sandbox-credentials-brokering`, `04-drives-vs-persistent-sandboxes`, `05-open-source-sdks`, `06-schedules`, `07-pr-review-agent`, `08-ai-gateway-modalities`, `09-build-something-real`, `10-python-on-vercel`, `11-durable-harness-vs-eve`, `12-skill-optimization-loop`, `13-daemons-vs-queues`, `hand-in`.

À noter : `data-track-bottom="true"` sur le `<footer>`, et les paliers 30 s / 120 s / 300 s montrent que **le temps passé et la profondeur de scroll sont mesurés** — le site sert lui-même de démo de la stack.

### 4. Le seul texte « caché » du HTML

Tout le contenu `sr-only` / `visually-hidden` est fonctionnel, jamais dissimulé :

```html
<span class="vbg-visually-hidden"> (opens in a new tab)</span>
<span class="vbg-visually-hidden"> command: npx eve init</span>
<span class="vbg-visually-hidden" role="status"></span>
```

Le unique `<div hidden="">` ne contient que les frontières RSC :

```html
<div hidden=""><!--$--><!--/$--></div>
```

Les `aria-hidden="true"` ne portent que les numéros décoratifs `01`…`13`. Aucun texte en `color: transparent`, `font-size: 0`, `opacity: 0` ou `display:none` porteur de contenu (vérifié dans les 2 CSS : les occurrences sont des utilitaires de design system).

### 5. Commentaires HTML

16 occurrences de `<!--` dans la source : **uniquement** les marqueurs React `<!--$-->`, `<!--/$-->`, `<!--$!-->` et les séparateurs `<!-- -->`. **Zéro commentaire d'auteur.**

### 6. Console

Aucun `console.log` applicatif. Les seules chaînes de console des bundles sont celles de Vercel Analytics, et elles ne s'affichent qu'en cas d'échec :

```
[Vercel Web Analytics] Failed to load script from ${r}. ${e}
[Vercel Web Analytics] Please import `track` from `@vercel/analytics/server` when using this function in a server environment
```

→ **Aucun message d'accueil, aucun hint en console.**

### 7. Le suffixe `-00`

`-00` est le **numéro d'édition** (« Challenge #00 » dans le `<title>`, le H1 et l'OG image), pas un index de série à énumérer :

| Hôte | HEAD |
|---|---|
| `paris-agent-stack-challenge-00.vercel.app` | **200** |
| `paris-agent-stack-challenge-01.vercel.app` | 404 |
| `paris-agent-stack-challenge-02.vercel.app` | 404 |

### 8. Image OG

`/opengraph-image?6e0f12189bd1b6e1` → PNG 1200×630, 50 493 o, inspecté visuellement : logo Vercel + « Paris Vercel Recruitment Challenge #00 » + la description. Aucun chunk `tEXt`/métadonnée cachée (seuls `IHDR`/`IDAT`/`IEND`).

---

## Endpoints

Toutes les routes inconnues renvoient la 404 Next de l'app : **HTTP 404**, `12381` octets, `text/html`, `X-Matched-Path: /404`, avec `<meta name="robots" content="noindex">`.

| URL | Méthode | Statut | Réponse résumée |
|---|---|---|---|
| `/` | GET / HEAD / OPTIONS | 200 / 200 / 204 | Page du challenge (59 647 o) ; `Allow: OPTIONS, GET, HEAD` |
| `/icon.svg` | GET | 200 | SVG 224 o, triangle Vercel, `fill` noir/blanc selon `prefers-color-scheme` |
| `/opengraph-image` | GET | 200 | PNG 1200×630, 50 493 o |
| `/robots.txt` | GET | 404 | Page 404 HTML (`noindex`), pas de fichier robots |
| `/llms.txt` | GET | 404 | Page 404 HTML |
| `/sitemap.xml` | GET | 404 | Page 404 HTML |
| `/humans.txt` | GET | 404 | Page 404 HTML |
| `/security.txt` | GET | 404 | Page 404 HTML |
| `/.well-known/security.txt` | GET | 404 | Page 404 HTML |
| `/.well-known/mcp.json` | GET | 404 | Page 404 HTML |
| `/mcp` | GET | 404 | Page 404 HTML |
| `/openapi.json` | GET | 404 | Page 404 HTML |
| `/api` | GET | 404 | Page 404 HTML (aucune route API) |
| `/api/health` | GET | 404 | Page 404 HTML |
| `/api/challenge` | GET | 404 | Page 404 HTML |
| `/api/submit` | GET | 404 | Page 404 HTML |
| `/api/hint` | GET | 404 | Page 404 HTML |
| `/api/graphql` | GET | 404 | Page 404 HTML |
| `/challenge` | GET | 404 | Page 404 HTML |
| `/challenge/00` | GET | 404 | Page 404 HTML |
| `/hints`, `/hint` | GET | 404 | Page 404 HTML |
| `/secret`, `/flag` | GET | 404 | Page 404 HTML |
| `/admin` | GET | 404 | Page 404 HTML |
| `/.env`, `/.git/config` | GET | 404 | Page 404 HTML |
| `/00`, `/next-event` | GET | 404 | Page 404 HTML |

**Aucun endpoint fonctionnel autre que les 3 assets statiques.** Il n'y a pas de formulaire : la remise se fait par `mailto:[email retiré]` (sujet prérempli) ou en présentiel via `https://luma.com/3br4reod` (événement externe, non sondé).

---

## Hypothèses sur ce que le recruteur teste vraiment

1. **Le jugement, pas la chasse au trésor.** Le site est une page statique propre, sans API ni flag. Un agent qui part en boucle sur `/api/submit`, `/flag`, `robots.txt` ou du base64 prouve exactement l'inverse de ce qui est demandé. La bonne lecture — « il n'y a rien de caché, tout est dans le texte » — est en soi le test.
2. **Le discours « ground rules » est le vrai filtre.** Citation exacte : *« You could give this whole list to a coding agent and it would crush it. […] But then you would not understand the answers or think critically about them, and you would fail to show your expertise. »* Le recruteur cherche quelqu'un qui sait déléguer **et** expliquer.
3. **L'item 09 est la seule chose qui compte.** *« Build something cool that you or somebody else is actually using. »* + *« This is the most important part. »* Le reste (01–08, 10–13) est de la préparation ; le livrable est un produit en prod, pas un notebook.
4. **La page est aussi une démo de la stack qu'il vend.** Next 16 + Turbopack + React 19 + Vercel Analytics + ISR 300 s + design system maison : le site est lui-même l'échantillon. Les events `time_on_page` (30/120/300 s), `scroll_depth` (25/50/75 %) et `section_viewed` montrent qu'il regarde l'engagement réel — donc un candidat qui prétend avoir « tout fait » sans avoir lu jusqu'à l'item 13 est détectable.
5. **Zéro piège caché = test de discipline.** Pas de `x-powered-by`, pas de CSP, CORS `*` : rien à exploiter. La seule « faiblesse » est l'absence de CSP, qui n'ouvre rien ici (page 100 % statique, aucun input).
6. **Le `-00`** suggère une série d'éditions (la #00 étant la première) ; les éditions 01/02 ne sont pas déployées à ce nom. Ne pas y voir un chemin secret.

---

## Rien trouvé (vérifié sans résultat)

- ❌ Aucun flag, secret, token, clé API, mot de passe dans le HTML, les 9 bundles JS ou les 2 CSS.
- ❌ Aucune chaîne `/api/`, `fetch(`, `POST`, `submit`, `hint`, `TODO`, `challenge` côté code applicatif (hors libellés de texte visibles).
- ❌ Aucun base64 suspect (rien à décoder).
- ❌ Aucun endpoint caché : `/api{,/health,/challenge,/submit,/hint,/graphql}`, `/mcp`, `/openapi.json`, `/.well-known/{security.txt,mcp.json}`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/humans.txt`, `/security.txt`, `/challenge{,/00}`, `/hints`, `/hint`, `/secret`, `/flag`, `/admin`, `/.env`, `/.git/config`, `/00`, `/next-event` → tous 404.
- ❌ Aucun commentaire HTML d'auteur, aucun texte masqué (display:none / color:transparent / font-size:0 / opacity:0 / sr-only) porteur d'indice.
- ❌ Aucun message console au chargement (pas d'easter egg).
- ❌ Aucun cookie, aucune session, aucun header `Link`, aucun `x-powered-by`, aucune CSP.
- ❌ Aucun `__NEXT_DATA__`, aucun `buildId` exposé, aucune route supplémentaire dans le payload RSC (une seule route : `/`).
- ❌ Aucune métadonnée cachée dans `icon.svg` ni dans l'OG image (PNG sans chunk texte).
- ❌ Les sous-domaines `-01` et `-02` n'existent pas (404).

---

## Inventaire des fichiers bruts

| Fichier | Taille | Contenu |
|---|---|---|
| `raw/index.html` | 59 647 o | HTML source complet (réponse GET /) |
| `raw/index.pretty.html` | 60 118 o | même HTML, une balise par ligne (lecture) |
| `raw/3il_s39e4fe-l.js` | 32 592 o | runtime Next + chemin de build pnpm |
| `raw/3-qir1zo_u30o.js` | 171 324 o | routeur App Router |
| `raw/25m2t6thqncct.js` | 229 752 o | React DOM + `window.next.version` |
| `raw/1vx5tsoyrhwr9.js` | 13 986 o | layout router / boundaries |
| `raw/3ajcw6vj7491p.js` | 3 059 o | Vercel Web Analytics loader |
| `raw/2yx0oj9rv_wux.js` | 4 265 o | **code applicatif** : `ChallengeAnalytics` + `CopyCommand` |
| `raw/turbopack-3h_ctkfaeun7f.js` | 11 199 o | runtime Turbopack |
| `raw/0c0hxoamwjsbw.js` | 112 594 o | bundle legacy `nomodule` |
| `raw/3_ocbj9vnqgye.css` | 28 413 o | CSS de la page (fonts, zéro commentaire) |
| `raw/vercel-brand.css` | 108 893 o | design system « VBG » |
| `raw/icon.svg` | 224 o | favicon |
| `raw/opengraph-image.png` | 50 493 o | carte OG 1200×630 |
