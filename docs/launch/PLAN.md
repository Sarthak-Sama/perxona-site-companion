# Launch sprint plan

Source: `docs/launch/LAUNCH-AUDIT.md` (§6, items 1–9). Vocabulary: `GLOSSARY.md`.

## Rules every task follows

- **Stack:** static HTML, CSS and vanilla JS in `public/`, Vercel functions in `api/`. No new npm dependencies and no build step for pages.
- **Look:** use `/assets/theme.css` tokens and the components in `public/assets/THEME.md` (pill buttons, 2px edges, hard shadows, Unbounded display type, yellow blob). Light and dark both work. Mobile at 375px works.
- **Chrome:** every page uses the canonical nav and footer markup (`docs/launch/CHROME.md`, written in Wave 1), plus `/assets/chrome.js` and `/assets/pages.css`.
- **Voice:** dictator satire in headlines, eyebrows and microcopy. Every page also states plainly what the product does. Category line: *"An AI support companion that does the clicking for your visitors."*
- **Honesty:** no invented customers, logos, stats, quotes presented as real, uptime numbers or certifications. No "showcase build" or "hackathon" wording. The product is in **early access**.
- **IP:** no "Aladeen", "Admiral General Aladeen", "Wadiya", "Order 66" or other references to existing films or franchises. Original in-world terms: **Supreme Mode** (the easter-egg toggle), **Generalissimo Clickwell of the Republic of Dropdownia** (house ruler), the Ministry of UX.
- **Testing:** keep it minimal. Load each page once on the local dev server (`http://localhost:3030`) and check the console has no errors.

## Wave 1: foundation (1 agent, runs first)

**T1 Shared chrome and cleanup**
- `public/assets/chrome.js`: theme toggle, mobile menu, Supreme Mode toggle with a toast (persisted in `localStorage` key `pxo-supreme`; it swaps text on `[data-supreme]` elements), and `[data-reveal]` on scroll. It must not crash when elements are missing.
- `public/assets/pages.css`: layout for content pages (page hero, prose, cards grid, two-column docs layout with a sticky sidebar, callouts, tables, legal prose, forms), plus the **early-access form** component (`.ea-form`).
- `public/assets/early-access.js`: progressive enhancement for any `form[data-early-access]`. It POSTs JSON to `/api/waitlist` and shows inline success or error states.
- `api/waitlist.js`: POST `{email, name?, company?, site?, plan?, note?, source}`. It validates the email, caps field lengths, drops bot submissions caught by a honeypot field `website`, and stores one JSON file per signup the way `api/manifest.js` does (Blob in production, `.data/` locally). Returns `{ok:true}`.
- Canonical nav: logo, Product (`/#setup`), Docs, Pricing, Use cases, Live demo (CTA), and an **Get early access** button (`/early-access/`). Canonical footer columns: Product (Set up, Live demo, Cloud sandbox, Pricing, Changelog), Learn (Docs, How it works, Use cases, Manifesto), Trust (Security, Privacy, Terms), Ministry of UX (Supreme Mode toggle). Write the exact markup to `docs/launch/CHROME.md`.
- Refactor `public/index.html` + `builder.js` and `public/pricing/` to use the canonical chrome and `chrome.js`, removing the duplicated theme, nav and Aladeen code.
- Rename everything Aladeen-related to Supreme Mode across `public/`. Replace the Aladeen testimonial with Generalissimo Clickwell. Remove the "Execute Order 66" line.
- Homepage copy: replace "Showcase build" with early-access wording. Add a plain category line under the H1. Label the testimonials as satire ("None of these rulers used our product. Most are dead."). In the install step, replace the Perxona allowlist sentence with a pointer to Docs.
- `public/404.html`, `public/robots.txt`, `public/sitemap.xml`, and OG/Twitter meta on `/` and `/pricing/`.
- `public/early-access/index.html`: the main signup page (plan interest, site URL, what you'd want the companion to do), with founder pricing locked for early-access regimes.

## Wave 2: pages (4 agents in parallel, after Wave 1)

**T2 Pricing rework** (`public/pricing/*` only)
- Tiers are metered in **decrees per month** (one Decree = one visitor request, however many steps it takes).
  - Petty Tyrant: $0. 1 site, 100 decrees/mo, default companion and voices, guardrails, a "Ruled by Be the Dictator" badge.
  - Supreme Leader: $49/mo ($39/mo billed annually). 3 sites, 2,500 decrees/mo, then $0.02 per decree. All avatars and voices, AI enrichment, explorer for logged-in apps, action recipes, no badge, email support.
  - Galactic Emperor: custom. Unlimited sites, volume decree pricing, SSO, custom voice and avatar, security review and DPA, SLA by contract, dedicated support.
- Every CTA goes to `/early-access/?plan=<tier>`. Remove the joke modal and the "every plan is unlocked" FAQ.
- The ROI calculator states its assumptions and labels results as estimates. Add a "decrees used" estimate that recommends a tier.
- FAQ covers: what counts as a decree, what happens at the limit (the companion pauses politely and nothing breaks), early-access and founder pricing, cancellation, data handling (link to `/security/`).

**T3 Docs** (`public/docs/` only)
- A single page with a sticky sidebar, built from `CONTRACT.md` and the README. Sections: Quickstart (60 seconds), Snippet attributes, Site maps (scan vs exploration, enrichment, pinning), Action recipes (with a JSON example), Guardrails, Voice and avatar, Browser support (voice input needs Chrome; typing works everywhere), Single-page apps, Troubleshooting, Limits. Code blocks get copy buttons. Explain the avatar-domain allowlist step honestly as a current early-access limitation that we enable for you on signup.

**T4 Trust cluster** (`public/security/`, `public/privacy/`, `public/terms/`)
- Security: what the companion can and can't do, guardrails (with the honest caveat that this is a client-side safety feature, not a security boundary), data flow diagram (Citizen voice → speech recognition in the browser → LLM → TTS), subprocessors (Vercel, ElevenLabs, Perxona, our LLM provider via an OpenAI-compatible gateway, Browserbase for the sandbox only), retention, responsible disclosure contact, and an honest "early-access hardening in progress" list.
- Privacy and Terms: plain-English drafts with a visible "Draft, pending legal review" banner. Contact address placeholder: `hello@bethedictator.example` (one constant to swap).

**T5 Story pages** (`public/use-cases/`, `public/manifesto/`, `public/changelog/`)
- Use cases: SaaS settings and billing, support deflection, accessibility and hands-free use, onboarding, internal tools. Each states the problem, what the companion does, a sample decree transcript, and which plan fits. No invented results.
- Manifesto: "Users should command software, not obey it." The founder voice, the dictator theme as a belief, the principles (asks before destroying, never hides, works on your site as it is), and the anti-goals.
- Changelog: dated entries reconstructed from `git log --oneline` (real history only, grouped by feature).

## Wave 3: orchestrator review

- Check that nav and footer links resolve, chrome is consistent, there are no IP terms (`grep -ri aladeen public`), no "showcase", copy honesty, and both themes work.
- Run the dev server and spot-check pages with a quick script that fetches every page and reports anything that isn't a 200.

## Not in this sprint (engineering roadmap)

Regime accounts and site ownership, write tokens for site maps, rate limits and origin allowlists on `/api/agent`, `/api/tts` and `/api/enrich`, the Decree Log, and Stripe billing. See audit §6, items 10–13.

## Status (17 Dec 2026)

Waves 1–3 are done, nothing is committed yet. New pages: `/early-access/`, `/docs/`, `/use-cases/`, `/manifesto/`, `/changelog/`, `/security/`, `/privacy/`, `/terms/` and `/404`. `/` and `/pricing/` are reworked. `api/waitlist.js` is new. The review found 0 broken links or anchors and 0 IP or "showcase" terms.

### Owner to-dos before going live
1. Swap the placeholders: `bethedictator.example` (canonical, OG, sitemap, robots) and `hello@bethedictator.example`.
2. Fill in the legal placeholders in `/privacy/` and `/terms/` (legal name, address, jurisdiction, liability cap, retention periods) and get legal review, then remove the draft banners.
3. Confirm what Perxona and the LLM gateway receive and retain, and update the `/security/` subprocessors table.
4. The production Blob store must accept **private** writes, otherwise `/api/waitlist` returns 503 by design (signups are personal data).
5. `/presentation/`, `/hosted-demo/` and `/avatar-lab.html` still use the old nav (they hold separate in-progress work). Move them to the canonical chrome later.
6. CONTRACT §3's guard word list is stale compared with `sdk/src/dom/guard.ts`. The docs follow the code.
7. Before paid launch: audit §6 items 10–13 (accounts and site ownership, rate limits and origin allowlists, Decree Log, Stripe).

## Pricing sprint (17 Dec 2026): from PRICING-STRATEGY.md

The site now follows `docs/launch/PRICING-STRATEGY.md` §13: four tiers (Self-Funded Coup $0 BYOK, Petty Tyrant $19, Supreme Leader $99 with founding pricing of $69, Galactic Emperor from $799), a manual verification queue for early access, and a demo video in place of the public live demos.

### Engineering follow-ups (not in this website sprint)
1. **Before 1 Jan 2027:**
   - Build the system prompt for `/api/agent` on the server, or reject any client-supplied prompt that doesn't match the SDK template.
   - Add an origin allowlist and per-IP limits (60 decrees/hr; 120 TTS requests/hr).
   - Set daily spend alarms at ai& and ElevenLabs.
2. SDK: default `data-preinit` to off (`sdk/src/index.ts:173`), so the avatar loads only when it's opened. Add `Cache-Control: s-maxage=600` on `/api/config`.
3. Cache greeting and filler audio per voice.
4. A per-site decree meter with hard stops per plan, and the pause message "The Supreme Leader is resting. Normal service on this site continues as usual."
5. A BYOK key vault, then Stripe.
6. Get Perxona's metering terms in writing, then re-run the cost model in PRICING-STRATEGY §3.3.
7. Record the 90-second demo video (`public/assets/video/`: demo.mp4, demo-poster.jpg, demo.en.vtt). Until it exists, the site shows a "request a live briefing" fallback.
8. Renew the subscriptions by 31 Dec (about $61/mo): Vercel Pro, ElevenLabs Starter, Perxona, and the domain and email. Prepay about $20 of ai& credit and cancel the paid Browserbase plan (PRICING-STRATEGY §9.1).
