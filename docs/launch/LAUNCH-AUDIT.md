# Be the Dictator: launch audit

*17 Dec 2026. Lenses used: product-lens (founder review, user journey audit, ICE), domain-modeling, marketing-council. Scope: the public site in `public/` plus the README's known gaps.*

## TL;DR

The core works and it's remarkable: paste a URL, get a site map, ship one script tag, and a talking avatar clicks through the site for visitors. The **site around that core is still a hackathon showcase**. A buyer can't find out how to install it properly, what it costs at scale, what happens to their visitors' voice data, or how to sign up. The pricing page tells them "every plan is effectively unlocked… showcase build".

**Verdict: GO for a public "early access" launch** once the P0 pages below exist and the copy stops saying "showcase". **NO-GO for paid self-serve** until the API abuse gaps in the README are closed (open LLM/TTS proxies, unauthenticated site-map writes). That's engineering work and isn't part of this page sprint.

---

## 1. Product diagnostic (brief)

| Question | Answer today | Gap |
|---|---|---|
| Who is it for? | "Your site." | Too broad. The best-fit buyer is a **SaaS product or support lead whose settings and billing screens drive "where is X?" tickets**. A second segment is accessibility (people who can't easily use a mouse). |
| What's the pain? | Buried settings | Not quantified on the site. The ROI calculator invents a ticket rate. Its assumptions should be stated in the open. |
| Why now? | Unstated | Real-time voice plus cheap fast LLMs plus lip-synced avatars only became fast enough in 2025–26. Say so. |
| 10-star version | n/a | The companion also tells you **what visitors asked for and couldn't find**: your UX debt, ranked. That's the moat and the paid upsell. |
| MVP | Builder + snippet + demo | Already exists. |
| Anti-goal | Unstated | We don't fill forms with personal data, take payments, or act without a "yes" on anything destructive. Say this on a trust page. |
| How do we know it works? | No metric | North star: **resolved decrees per site per week** (a visitor request that ended with the right control reached). |

## 2. Founder review: PMF signal score **3 / 10**

- **Usage growth (1/10):** No accounts and no analytics, so nothing is measured.
- **Retention (1/10):** No owner identity, so nobody can come back to "their" site.
- **Revenue (2/10):** A pricing page exists but has no way to pay or join, and "Unlimited" on a plan that pays for LLM and ElevenLabs costs on every use is a margin trap.
- **Moat (6/10):** The site-map engine (crawl, explorer, AI enrichment, reveal paths) and the confirmation guardrail are genuinely hard to copy.
- **The 10x thing:** the **Decree Log**, a record of what visitors ask for. It turns a widget into a product-insight tool and justifies the paid tier.
- **Building things that don't matter (yet):** more avatar and scene polish, and the lip-sync lab in the public footer.

## 3. User journey audit (new visitor → first win)

| Step | Time | Friction |
|---|---|---|
| Land on `/` | 0:00 | The hero is clear. Four nav items compete (Set up, How it works, Cloud sandbox, Live demo). |
| Try the mini demo | 0:30 | Delightful, the best part of the page. |
| Scan my site | 1:00–2:00 | Works with no signup. Good. |
| Get snippet | 3:00 | **"Add your domain to the Perxona publishable key's allowlist"** is an internal detail exposed to customers, and it's a dead end for them. |
| "Is it installed? / how do I configure it?" | ∞ | **No docs.** `data-*` attributes, action maps, guardrails and browser support are only in `CONTRACT.md`. |
| "Is it safe? What about my users' voices?" | ∞ | **No privacy policy, terms or security page.** That blocks any B2B buyer. |
| "I want this for my company" | ∞ | **No signup, waitlist or contact.** The pricing CTAs open a joke modal. Every lead is lost. |

**Time to first win:** about 3 minutes, which is excellent. **Time to a buying decision:** never, because the path ends there.

**Top 3 onboarding fixes:** (1) a real early-access capture on every CTA, (2) docs with a 60-second quickstart, (3) hide the Perxona-allowlist step from customers. Until that's fixed in the product, the docs explain it plainly.

## 4. Domain model findings

A `GLOSSARY.md` now holds the canonical terms. The modeling showed three **entities the product implies but doesn't have**:

1. **Regime (customer workspace / owner).** Nobody owns a Site. That's why anyone can overwrite a site map (security) and why we can't bill (revenue). Every paid feature depends on this entity.
2. **Decree (a visitor request) and its outcome.** It's already in the theme vocabulary but never recorded. Recording it gives the Decree Log, the usage meter (the billing metric) and the north-star metric.
3. **Usage.** Pricing is per domain and per control count, but **cost is driven by conversations** (LLM tokens plus TTS characters). Plans have to be metered on decrees, or every heavy user loses money for us.

**Naming collision:** "Aladeen" (UI joke) vs "Decree" (domain). "Aladeen" and "Admiral General Aladeen" come from *The Dictator* (Paramount, 2012). That's a real IP and trademark exposure for a commercial product, and our brand name already invites the comparison. **Replace it with an original in-world vocabulary:** "Supreme Mode" and a made-up ruler, *Generalissimo Clickwell of the Republic of Dropdownia*. "Execute Order 66" (Star Wars) should go too.

## 5. Marketing council (simulated)

> Simulated council: each take is built from the advisor's published frameworks and positions, not their actual review.

**Question:** How should a voice companion that clicks for visitors position itself at launch, and how hard should it lean on the "Be the Dictator" theme?
**Seated:** April Dunford, Seth Godin, Alex Hormozi, with Rory Sutherland as the dissenter on "be serious".

**Dunford (positioning against alternatives).** The competitive alternatives aren't other avatars. They're *the help center, the support chat queue, and doing nothing*. The unique attribute is that it **does the clicking** instead of linking to an article. Frame it in an existing category buyers already budget for, **"AI support / in-app guidance"** (the Intercom Fin and Pendo/WalkMe shelf), as the version that acts. A cute theme is fine as long as the first sentence states the category plainly. *Bottom line: the category goes in the H1 sub-line. The joke goes in the voice.*

**Godin (remarkability, smallest viable audience).** The dictator theme is the purple cow. Nobody screenshots "AI in-app guidance", but people share "endorsed by Napoleon". Pick the smallest viable audience, SaaS teams with gnarly settings pages, and give them a manifesto worth agreeing with: *users should command software, not obey it*. *Bottom line: keep the theme and make it a belief, not just a gag.*

**Hormozi (value equation, offer).** Dream outcome (fewer tickets) is unproven on the page, perceived likelihood is low (no proof, no docs), time delay is great (60 seconds), effort is low. So fix likelihood: real docs, a security page, and a guarantee-like risk reversal. Price on the metric that tracks value, decrees, not domains. Offer founder pricing locked for early-access regimes so joining the list today is worth something. *Bottom line: a capture-and-commit offer beats a "Seize Control" joke modal.*

**Sutherland (dissent: don't sand off the absurdity).** Buyers forgive a weird brand if the trust signals are costly and boring: a real privacy policy, a subprocessor list, a changelog. Those "expensive" signals give the jokes permission to exist. *Bottom line: be absurd in tone and pedantic in trust pages.*

**Where they disagree**
1. *Category clarity vs remarkability* (Dunford vs Godin). Settle it by putting the plain category in the sub-headline and meta description and keeping the joke in the H1 and section eyebrows.
2. *Fake testimonials.* Godin and Sutherland enjoy them. Dunford and Hormozi see zero proof value. Settle it by keeping them as **clearly labelled satire** ("None of these people used our product. They're dead.") and adding a real proof slot (the live demos) beside them.

**Chair's synthesis.** Position it as *"the AI support companion that does the clicking"*, with the dictator theme as the voice. Every humorous page sits next to a plain-language one. Do: an early-access offer with founder pricing, decree-metered tiers, a docs and trust cluster, a manifesto. Tripwire (Dunford): if early-access signups ask "what is this?", the joke has eaten the category.

## 6. ICE prioritization of gaps

| # | Gap | I | C | E | ICE | Priority |
|---|---|---|---|---|---|---|
| 1 | Early-access capture (`/api/waitlist` + form on every CTA) | 5 | 5 | 2 | 12.5 | P0 |
| 2 | Pricing rework: decree-metered tiers, honest copy, real CTAs | 5 | 4 | 2 | 10 | P0 |
| 3 | Docs (`/docs/`: quickstart, attributes, site maps, guardrails, FAQ) | 5 | 5 | 3 | 8.3 | P0 |
| 4 | Trust cluster: `/security/`, `/privacy/`, `/terms/` | 5 | 4 | 3 | 6.7 | P0 |
| 5 | Remove "showcase build" and the IP-risky references, unify the shared chrome | 4 | 5 | 2 | 10 | P0 |
| 6 | Manifesto / about (`/manifesto/`) | 3 | 3 | 1 | 9 | P1 |
| 7 | Use cases (`/use-cases/`) | 4 | 3 | 2 | 6 | P1 |
| 8 | Changelog (`/changelog/`) | 2 | 4 | 1 | 8 | P1 |
| 9 | 404, robots.txt, sitemap.xml, OG/Twitter meta | 3 | 5 | 1 | 15 | P1 (cheap) |
| 10 | Regime accounts and site ownership (auth) | 5 | 4 | 5 | 4 | P0 for paid launch, next sprint |
| 11 | Rate limits and origin allowlist on paid routes | 5 | 5 | 3 | 8.3 | P0 for paid launch, next sprint |
| 12 | Decree Log dashboard | 5 | 3 | 5 | 3 | P2 (the moat) |
| 13 | Stripe billing | 4 | 4 | 4 | 4 | P2 (after #10) |

This sprint ships #1–9. Items #10–13 are the engineering roadmap and are documented, not built.
