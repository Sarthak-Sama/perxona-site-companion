# Be the Dictator: pricing strategy

*Ministry of Revenue, report by "The Treasurer" (head of finance). 17 Dec 2026. Lenses: product-lens (founder review and ICE prioritization, aimed at pricing and packaging) and marketing-council (offer and pricing session). Scope: unit economics, market, tiers, BYOK, gated early access, demo video, and break-even. The last section is a file-by-file build spec.*

> The Treasurer's house rules: no "unlimited" on anything that calls a paid API. Every tier must keep at least 60% gross margin at typical usage and at least 35% at heavy usage, measured at **100% of the included quota**. Every free thing has a hard stop.

---

## 1. Executive summary

| Tier | Price | Includes | Margin (typical / heavy, at 100% use) |
|---|---|---|---|
| **Self-Funded Coup** (BYOK) | $0 | 1 site, your own ElevenLabs + Perxona + LLM keys, 1,000 decrees/mo through our relay, badge | ~$0.50/mo cost to us, available once the key vault ships |
| **Petty Tyrant** | $19/mo ($15/mo annual) | 1 site, 300 decrees, hard stop, badge | 70% / 48% |
| **Supreme Leader** | $99/mo ($79/mo annual) | 3 sites, 1,500 decrees, then $0.05 each (spend cap), no badge | 67–73% / 40–51% |
| **Galactic Emperor** | from $799/mo, annual | unlimited sites, 15,000 decrees, then $0.04, SSO/DPA/SLA | 70% / 44% |

Every new regime starts with a free **14-day Provisional Government** (1 site, 100 decrees, hard stop), which begins after we have verified the site. The first 20 Supreme Leaders get a **Founding Regime** rate of $69/mo, locked for 12 months.

- **Cost per decree** (one visitor request): about **$0.011** typical, **$0.027** heavy, **$0.07–0.08** worst case. Add an unverified Perxona allowance of $0.005–0.01. Loaded planning figures: **$0.016 typical, $0.03 heavy, $0.08 worst**.
- **The current draft loses money.** Supreme Leader at $49 with 2,500 decrees and $0.02 overage gives 15% margin at typical usage and **−56% at heavy**, and its overage price is below heavy cost. It goes.
- **BYOK verdict:** keep it as a free tier, but honestly labelled "possible but troublesome". It costs us almost nothing in API spend, but our architecture **cannot** support it today: all keys are global environment variables. Ship it after regime accounts and an encrypted key vault exist. Until then it appears on the pricing page as "by invitation" and acts as a decoy that steers people to paid tiers. Its vendor floor is about $31/mo before the first decree, against $19 for Petty Tyrant.
- **Break-even:** the lean stack costs about $61/mo fixed, plus about $32/mo of trial burn. **Two Founding Regimes, or one Supreme Leader plus one Petty Tyrant, cover it.**
- **Demos:** swap `/demo/` and `/hosted-demo/` for a 90-second recorded video on every public surface. Keep both live demos behind an access code for sales calls only.

---

## 2. Founder review (product-lens Mode 2, pricing and packaging)

**What this is trying to be:** a self-serve, usage-metered "AI support companion that does the clicking". It sits on the Intercom Fin / DAP (Pendo, Userpilot) shelf, sold to SMB SaaS teams.

| Signal | Score | Evidence |
|---|---|---|
| Usage growth | 1/10 | No accounts. Local telemetry only: 124 decrees in `.data/logs` (28 Nov to 7 Dec 2026), all internal. |
| Retention | 1/10 | No owner identity and no way to return to "my site". |
| Revenue | 2/10 | The pricing page exists, but there is no billing, no metering and no site key. The draft prices are below cost at heavy use (§7). |
| Moat | 6/10 | The site-map engine (crawl, explorer, enrichment, reveal paths), the guardrails, and the avatar + voice + action combination. |
| **Unit economics** | **3/10** | Cheap per decree, but the paid routes are **open proxies**: `/api/agent` accepts any `system` prompt from any origin. That makes it a free general-purpose LLM for the internet, billed to us. The 3D avatar also **pre-initialises on every page view** (`sdk/src/index.ts:173`, `setTimeout(go, 600)`), so Perxona usage scales with *page views*, not decrees. |

**The one thing that would 10x revenue:** metering. A per-site decree counter tied to a site key is, in one build, the billing meter, the abuse limiter, the Decree Log seed and the north-star metric.

**Things built that don't matter for revenue yet:** the cloud sandbox (Browserbase), which is the most expensive surface per anonymous visitor and has no conversion path, and the avatar lab.

### Feature prioritization (product-lens Mode 4, ICE = Impact × Confidence ÷ Effort)

| # | Revenue / cost item | I | C | E | ICE | Call |
|---|---|---|---|---|---|---|
| 1 | Swap live demos for a video on public pages | 5 | 5 | 1 | 25.0 | Now (website) |
| 2 | Perxona lazy init (`data-preinit` defaults to off) | 5 | 4 | 1 | 20.0 | Next sprint (SDK) |
| 3 | Manual site-verification flow (meta tag / DNS / file, checked by hand) | 4 | 4 | 1 | 16.0 | Now (copy + ops) |
| 4 | Cache greeting and "On it." filler audio | 2 | 5 | 1 | 10.0 | Next sprint |
| 5 | Server-side gate: origin allowlist, rate limits, fixed server prompt on `/api/agent` and `/api/tts` | 5 | 5 | 3 | 8.3 | **Before 1 Jan** |
| 6 | Pricing page rework (this spec) | 4 | 4 | 2 | 8.0 | Now (website) |
| 7 | Per-site decree meter + hard stops | 5 | 4 | 3 | 6.7 | Before first paid invoice |
| 8 | Stripe billing | 4 | 4 | 3 | 5.3 | After #7 |
| 9 | Prompt caching (DeepSeek direct, or confirm ai& passes cache discounts) | 3 | 3 | 2 | 4.5 | Q1 |
| 10 | BYOK encrypted key vault | 3 | 3 | 4 | 2.3 | After accounts |

---

## 3. Cost model

### 3.1 What one decree consumes (inferred from the code and local logs)

| Driver | Source in repo | Figure used |
|---|---|---|
| LLM rounds per decree | `MAX_ITER = 8` (`sdk/src/voice/agent.ts:36`). Local logs: 356 `llm_request` / 124 `user_send` | **2.9 average**. Final-round distribution: 1 round 15, 2 rounds 40, 3 rounds 36, 4–7 rounds 25 |
| Input tokens per round | System prompt rules about 4.7 KB (`sdk/src/prompt.ts`); site map ≤ 4 KB (views) or ≤ 7.8 KB (compact); tool schemas 3.8 KB (`lib/tool-schemas.js`); motion list about 0.6 KB; growing history (≤ 60 messages) | **~3,500 low, ~4,500 typical, ~10,000 worst** |
| Output tokens per round | `max_tokens: 400` (`lib/stream-agent.js`). Replies are capped at about 25 words by the prompt | ~80 typical, 400 worst |
| TTS characters per decree | Logs: 408 `tts_request`, 17,395 chars over 124 decrees, mean 42.6 chars per request, p90 79. Each request is capped at 1,200 chars (`api/tts.js`) | **60 low, 140 typical, 350 heavy, 1,000 worst** |
| Per-session greeting | "Hi! I can drive this site for you…" = 62 chars, at about 2.5 decrees per session | ~25 chars per decree amortized |
| STT | Browser Web Speech (`sdk/src/voice/stt.ts`). `localFallback.ts` is a **local, LLM-free executor**, not a paid STT | $0 |
| Model fallback | On a 5xx, `deepseek-v4-pro` (`LLM_FALLBACK_MODEL`) | about 3–4× LLM cost on affected decrees |

### 3.2 Public prices (checked 17 Dec 2026)

| Vendor | Price used | Source |
|---|---|---|
| LLM via ai& (`deepseek-v4.1-flash-1017`) | $0.30 / 1M input, $0.60 / 1M output, no cache discount assumed | Bifrost aggregator listing for aiand, [getmaxim.ai](https://www.getmaxim.ai/bifrost/llm-cost-calculator/provider/aiand.md). ai& does not publish its own page |
| ai& fallback `deepseek-v4-pro` | $1.00 in, $2.50 out | same |
| DeepSeek direct (alternative) | Flash: cache miss $0.15 off-peak / $0.30 peak; **cache hit $0.003 / $0.006**; output $0.60 / $1.20 | [api-docs.deepseek.com/quick_start/pricing](https://api-docs.deepseek.com/quick_start/pricing) |
| ElevenLabs Flash TTS | **$0.04 per 1K chars** on every plan. Starter $6 (150K), Creator $22 (550K), Pro $99 (2.475M), Scale $299, Business $990 | [elevenlabs.io/pricing/api](https://elevenlabs.io/pricing/api). The plan rows are unlabelled on the page, so I matched them by order |
| Perxona | Free (20 credits); **$25/mo (150 credits, "Let's Talk")**; Enterprise custom. Credits are consumed by "Behavior AI motions, voice, chat LLM". **Per-session metering for Connect/presenter is not published** | [perxona.ai/pricing](https://perxona.ai/pricing) |
| Browserbase | Developer $20/mo with 100 browser-hours, then $0.12/hr; Startup $99 with 500 hrs, then $0.10/hr. Free plan has 1 hr. A restructuring was reported in Nov 2026 and is unconfirmed | [docs.browserbase.com plans](https://docs.browserbase.com/account/billing/plans), [toolradar](https://toolradar.com/tools/browserbase/pricing) |
| Vercel | Pro $20 per seat per month including $20 of usage credit. Active CPU about $0.128/hr. Hobby is for non-commercial use | [vercel.com/docs/plans/pro-plan](https://vercel.com/docs/plans/pro-plan) |
| Stripe | 2.9% + $0.30 (US cards) | Stripe standard |

### 3.3 Cost per decree

| Line | Low | Typical | Heavy (blended) | Worst (single decree, capped) |
|---|---|---|---|---|
| LLM input | 2 rounds × 3.5K = 7K → $0.0021 | 3 × 4.5K = 13.5K → $0.0041 | 5 × 7K = 35K → $0.0105 | 8 × 10K = 80K → $0.0240 |
| LLM output | 120 tok → $0.0001 | 240 → $0.0001 | 400 → $0.0002 | 3,200 → $0.0019 |
| TTS | 60 ch → $0.0024 | 140 ch → $0.0056 | 350 ch → $0.0140 | 1,000 ch → $0.0400 |
| Greeting (amortized) | $0.0010 | $0.0010 | $0.0010 | $0.0025 |
| Vercel (functions, transfer, logs) | $0.0003 | $0.0005 | $0.0010 | $0.0020 |
| **Subtotal (verified prices)** | **$0.006** | **$0.011** | **$0.027** | **$0.071** |
| Perxona allowance (**unverified**) | $0.003 | $0.005 | $0.005 | $0.010 |
| **Loaded planning cost** | **$0.009** | **$0.016** | **$0.030** (rounded) | **$0.080** |
| Worst case if the fallback model `v4-pro` answers | | | | **≈ $0.14** |

**Sensitivity.** If ElevenLabs bills $0.10/1K instead of $0.04 (older or overage rates), typical loaded cost rises to $0.025. Every tier below still clears 55% at typical usage. If the agent moves to DeepSeek direct with prompt caching (about 75% of each round's input is the cacheable system prefix), typical LLM cost falls from $0.004 to about $0.0015.

**Perxona scenario risk (the big unknown).** Suppose Perxona charges 1 credit per presenter session at the $25/150 rate. That is $0.167 per session, or **+$0.067 per decree**, and typical loaded cost becomes about $0.08. Worse, because of `preinit` this happens **per page view**. A customer page with 50,000 views a month would then cost about $8,000 in Perxona credits with zero decrees. **No paid plan may go live until Perxona confirms its metering in writing and `preinit` defaults to off.** The fallback: a "voice-only" companion (the 2D blob, no 3D avatar) for Petty Tyrant if Perxona's per-session cost exceeds $0.02.

### 3.4 Other cost events

| Event | Cost |
|---|---|
| AI enrichment of one site map (12 items per batch, `max_tokens` 7,000) | about 150 controls → 13 batches × (2K in + 2K out) → **~$0.025 per run** |
| Scan (`/api/crawl`) | Vercel only, under $0.001 |
| Builder voice preview (`/api/tts`, 62 chars) | $0.0025 per click |
| Live demo `/demo/`, per engaged anonymous visitor | greeting + ~3 decrees + a Perxona session → **$0.05–0.25** depending on Perxona |
| Cloud sandbox, per 10-minute session | Browserbase $0.02 + ~5 decrees $0.08 + Perxona → **$0.10–0.30** |
| Launch spike: a front-page day with 20,000 visitors, 20% trying the live demo, 3 decrees each | 12,000 decrees → **$190–$960**, plus Perxona credit exhaustion within minutes. This is why §10 swaps in the video |

### 3.5 Fixed monthly costs (minimum to run at all)

| Item | Lean (cohort 1) | Growth (about 20 paying regimes) |
|---|---|---|
| Vercel Pro (commercial use) | $20 | $20 |
| ElevenLabs | Starter $6 (150K chars ≈ 1,000 decrees) | Creator $22 → Pro $99 at about 2.5M chars |
| Perxona | $25 (150 credits; metering TBC) | Enterprise quote (budget $100–300, **unknown**) |
| LLM (ai&) | $0 fixed, prepay $20 float | usage only |
| Browserbase | **$0** (free plan, 1 hr for sales calls) | $0–20 |
| Domain + email | about $10 | about $10 |
| **Total fixed** | **≈ $61/mo** | **≈ $150–450/mo** |

---

## 4. Market comparison (checked 17 Dec 2026)

| Product | Model | Published or reported price | Anchor for us | Source |
|---|---|---|---|---|
| Intercom Fin | per resolution | **$0.99/resolution**. On another helpdesk, reportedly $49/mo base including 50 | Value ceiling: a decree that resolves is worth up to ~$1 to a support team | [intercom.com help](https://intercom.com/help/en/articles/8205718-fin-resolutions), [featurebase](https://www.featurebase.app/blog/fin-ai-pricing) |
| Sierra | per resolved conversation | about $1.50/resolution; contracts from about $150K/yr (reported) | Enterprise ceiling | [fin.ai/learn/sierra-ai-pricing](https://fin.ai/learn/sierra-ai-pricing) |
| Decagon | per conversation or resolution | reportedly a $50K platform fee; $95K–590K/yr | Enterprise ceiling | [featurebase](https://www.featurebase.app/blog/decagon-pricing.md) |
| Tidio Lyro | conversations | about $33–39/mo for 50 Lyro conversations, up to about $583–700 for 1,000 | SMB: **$0.58–0.78 per AI conversation** | [tidio.com/pricing](https://www.tidio.com/pricing), [helply](https://helply.com/blog/tidio-pricing) |
| Chatbase | message credits | Basic $150/mo for 4,000 credits; extra $40 per 1,000; badge removal $99/mo | SMB: **~$0.04 per message**; badge removal is a paid lever | [eesel](https://www.eesel.ai/blog/chatbase-pricing), [markaicode](https://markaicode.com/pricing/chatbase-pricing/) |
| Crisp | flat per workspace | Mini $45, Essentials $95, Plus $295; AI budgets $5/$25/$75 | SMB flat-fee anchor around $95 | [dupple](https://dupple.com/learn/crisp-pricing) |
| Voiceflow | credits | about $0.005 per chat message, $0.05 per phone minute (reported) | Infra floor | [eesel](https://www.eesel.ai/blog/voiceflow-pricing) |
| Userpilot | MAU | about $249–299/mo entry; Growth from $849; Vendr median about $18K/yr | DAP: in-app guidance starts at **~$250/mo** | [userguiding](https://userguiding.com/alternatives/userpilot), [vendr](https://www.vendr.com/marketplace/userpilot) |
| Appcues | MAU | about $249–300/mo Start; about $750 Grow (reported, not published) | same shelf | [userpilot blog](https://userpilot.com/blog/appcues-alternatives/) |
| Chameleon | MTU | Startup about $279/mo for 2,000 MTU; Growth about $999 | same shelf | [chameleon.io](https://www.chameleon.io/alternative/pendo-alternatives) |
| Pendo | MAU | free to 500 MAU; paid by quote; Vendr median about $48.7K/yr | Mid-market anchor | [betterstack](https://betterstack.com/community/comparisons/pendo-alternatives/) |
| Command AI (now Amplitude Guides & Surveys) | quote | $149–249 "from" (third-party listings) | Closest "does it for you" in-app assistant | [spotsaas](https://www.spotsaas.com/product/commandbar/pricing) |
| ElevenLabs Agents widget | per minute | $0.08/min voice (+ LLM tokens) | DIY voice floor: a 30-second decree ≈ $0.04 | [elevenlabs.io/pricing/api](https://elevenlabs.io/pricing/api) |
| Vapi / Retell | per minute | Vapi $0.05/min hosting + models (about $0.08–0.13 all-in); Retell $0.07–0.31/min | Voice-agent infra floor | [dupple](https://dupple.com/learn/vapi-vs-retell-ai), [retellai](https://www.retellai.com/blog/revealing-vapi-ai-pricing) |

*Most figures above are from third-party reviews, several written by competitors. Treat them as anchors, not quotes.*

**Read-out:** the market prices AI conversations at **$0.04 (infra/credits) to $0.99 (outcome)**. Our proposed effective price of $0.063–0.066 per included decree, and $0.05 overage, sits near the infra end while doing more (voice + avatar + action). That leaves room to add a per-resolution tier later.

---

## 5. Personas, segments and willingness to pay

| Segment | Who signs | Pain they budget for | WTP / mo | Alternatives they compare us with | Our tier |
|---|---|---|---|---|---|
| Indie / solo SaaS (MRR under $10K) | founder | "users can't find settings", no support staff | $0–29 | Crisp free/Mini, Chatbase Hobby, doing nothing | Petty Tyrant or Self-Funded Coup |
| **SMB SaaS (primary ICP)**: 5–50 staff, settings-heavy app, 2K–50K MAU | head of support or product | "where is X?" tickets, onboarding drop-off | **$79–299** | Userpilot/Appcues (~$250), Tidio/Chatbase ($39–150), Fin ($0.99/res) | **Supreme Leader** |
| Mid-market SaaS (50–500 staff) | VP CX or product + security review | ticket deflection at scale, accessibility | $500–2,000 | Pendo, Fin, Command AI | Galactic Emperor |
| Agencies | agency owner reselling to clients | a differentiator to sell | $199–499 for about 10 sites | white-label chatbots | Not yet. A "Junta" agency plan later, once accounts support multiple regimes |
| Accessibility-driven (public sector, nonprofits, EU sites after the European Accessibility Act) | digital or accessibility lead | hands-free use, compliance pressure | moderate, slow procurement | overlays, human remediation | Supreme or Emperor. **Never claim compliance** |
| E-commerce | growth marketer | conversion | low per decree, very high traffic | chat widgets | **Not an ICP at launch.** Page-view-heavy, the Perxona risk is greatest here, and there are few buried controls |

**How much can we take out of them?** For the primary ICP, the value ceiling is tickets avoided. At $5–15 per ticket (stated as an assumption) and 10% of decrees avoiding a ticket, 1,500 decrees are worth $750–2,250/mo. Charging $99 captures under 15% of that value, which leaves an easy ROI story. **The constraint is credibility, not value**: we have no case studies, so stay in the band where the buyer can expense it without a meeting (under about $100/mo).

---

## 6. Marketing council session

> Simulated council: each take is built from the advisor's published frameworks and positions, not their actual review.

### The question before the council
How should "Be the Dictator" package and price a voice companion whose cost scales with every visitor request, when the founder's vendor subscriptions lapse in two weeks and there are no customers yet? Also: should there be a free "bring your own keys" tier?

### Seated: Alex Hormozi, Russell Brunson, April Dunford, Seth Godin (dissenter), Rory Sutherland (dissenter). Council session.
Hormozi and Brunson fit the offer and pricing question. Dunford covers packaging against alternatives. Godin dissents against a race to the bottom and against funnel pressure. Sutherland dissents on "price as logic".

---

### Alex Hormozi: value equation and unit math
Which variable is weakest? *Perceived likelihood.* Nobody has seen this work on a site like theirs, there are no case studies, and a dictator brand adds doubt. Time delay is excellent (one script tag) and effort is low. So the offer has to manufacture certainty: a verified install done *for* them, and no charge until it has worked. "You pay nothing until your companion has resolved 25 decrees on your territory" is a cheap guarantee: 25 decrees cost us about $0.40.

On price: his documented position is never to compete on price. $49 for 2,500 decrees prices a voice-and-action product below a text chatbot (Chatbase $150/4,000). Raise the core offer to about $99 and stack value instead of volume: done-for-you scan and enrichment, guardrails, and a monthly "what your citizens asked for" email (the seed of the Decree Log). Money Models logic: the Founding Regime rate should get cash in the door in January to fund the next two customers.
**Bottom line:** $99 core plan, risk reversal tied to resolved decrees, done-for-you onboarding as the stack.

### Russell Brunson: value ladder
Where does a customer go next? Today the ladder is "free forever → $49", a front end that loses money and a back end that doesn't exist. Rebuild it as a ladder: **video (free bait) → Provisional Government trial (free, gated) → Petty Tyrant ($19) → Supreme Leader ($99) → Galactic Emperor ($799+)**. The BYOK tier is the classic "free but you do the work" rung. Its job is to make the done-for-you rung look obviously better. Hook, story, offer: the hook is the avatar clicking a buried toggle in the video; the story is the founder's "users should command software" epiphany (the manifesto); the offer is the founding rate. Brunson would want the video above the fold on every page. (His funnel urgency tactics transfer poorly to B2B, so keep the scarcity real: we truly admit regimes in small batches.)
**Bottom line:** a ladder with the video as the hook, and BYOK as the decoy rung under Petty Tyrant.

### April Dunford: positioning against alternatives
What would customers do if we didn't exist? Their help center, their chat widget (Intercom, Crisp, Tidio), a product tour (Userpilot, Appcues), or nothing. The price has to make sense *against those*, not against other avatars. Next to a $250/mo DAP or a $0.99/resolution Fin, $99 for 1,500 decrees reads as "obviously cheaper, does more". Next to a $45 Crisp it needs a reason: **it does the clicking.** Package by capability buyers recognise: the explorer for logged-in pages and action recipes are the Supreme Leader line, because that's what makes it better than a chatbot. Keep tier names themed, but every card needs a plain-English "for whom" line, or sales can't pitch it.
**Bottom line:** anchor the page against chat widgets and product tours, not against other AI avatars, and put a plain "who it's for" line on every card.

### Seth Godin (dissent): race to the bottom, and who it's for
Dissent: a free tier that anyone can sign up for attracts the people who will never pay, and with a per-request cost they also attract a bill. The smallest viable audience is SaaS teams with gnarly settings pages. Serve them so well they tell others. "We verify every territory before annexation" isn't friction; it's permission, and it fits the brand. He'd also warn that a BYOK tier mostly attracts tinkerers who want to see how it works, not customers. Fine, if it's honest about that and costs us nothing.
**Bottom line:** no open free hosted plan. Be choosy in public; the gate is part of the remarkable story.

### Rory Sutherland (dissent): price as signal
Dissent against "logic says cheapest wins": a $19 plan next to a $0 BYOK plan and a $99 plan is a **decoy architecture**. The visible nine-step BYOK setup is a costly signal that makes "we handle it" feel worth paying for. That is 100× cheaper than arguing it. He'd push the absurd-but-effective move: *publish* the vendor bills you'd pay yourself ($6 + $25 + LLM) right next to the $19 plan. On the gate: a waitlist and verification signal exclusivity and care, while live demos for every anonymous visitor signal "cheap toy". A well-made video is a more "expensive" signal than a flaky live demo.
**Bottom line:** make the BYOK effort visible, and let the manual verification read as a luxury, not a delay.

---

### Where the council disagrees
1. **Free hosted tier or not.** Brunson wants a free rung for volume. Godin and the Treasurer want no open free hosted plan. *Trade-off:* lead volume versus cost exposure while there's no meter. *Settle it:* a gated 14-day trial with a hard stop gives Brunson his rung with bounded cost (at most $8 per trial worst case). Revisit an open free tier once metering and rate limits exist.
2. **Price level.** Hormozi says go premium ($99+). Dunford agrees only if the page anchors against DAPs. Godin warns that a high price with no proof reads as arrogance. *Trade-off:* margin and positioning versus conversion with zero social proof. *Settle it:* the $69 Founding Regime rate for the first 20 regimes tests WTP. If fewer than 5 of the first 30 verified regimes convert, test $79 list.
3. **Urgency.** Brunson and Hormozi like scarcity; Godin and Sutherland want it real. *Settle it:* the scarcity is real (admitting at most 5 territories a week because verification is manual), so state the reason.
4. **BYOK prominence.** Sutherland wants it shown loudly as a decoy. Dunford worries it confuses the "for whom". *Settle it:* show it as a card on the pricing page only, not on the homepage, with the nine steps behind a disclosure.

### Chair's synthesis
Go with a gated ladder: video → verified 14-day trial → Petty Tyrant $19 → Supreme Leader $99 (Founding $69) → Galactic Emperor $799+, plus a BYOK Coup card as a decoy that launches only when the key vault exists.
- **Do:** rebuild the pricing page per §13; swap live demos for a video; run the verification flow by hand for cohort 1; collect no money until metering and the API gate exist.
- **Tripwire (Godin):** if fewer than 1 in 6 verified trial regimes reach 25 resolved decrees, the problem is the product or the ICP, not the price. Stop tuning prices.
- **Tripwire (Treasurer):** if any site's average loaded cost exceeds $0.04 per decree for two weeks, cap it and investigate.
- **Execute with:** this spec (§13) for builder agents; the motion-studio skill only if a code-rendered promo is wanted *in addition to* the real screen recording.

---

## 7. Recommended packaging with margins

### 7.1 The value metric: decrees
- **Decrees vs resolutions:** resolutions track value best (Fin), but we can't measure outcomes yet (no Decree Log). Decrees track **cost** and are measurable once the meter exists. Offer "per resolved decree" as a Galactic Emperor option later.
- **Decrees vs minutes:** minutes punish idle avatars and slow talkers, and buyers can't forecast them. Rejected.
- **Metering rules (publish these):** a decree is one Citizen request that reaches the model. The Citizen's "yes" to a confirmation is part of the same decree. The greeting, empty or garbled input that never reaches the model, and requests that fail because of *our* error are not counted. Safety caps: at most 8 model rounds per decree (already in code), at most 1,200 characters of speech per reply (already in code), at most 20 decrees per Citizen session, and at most 60 decrees per hour per IP.

### 7.2 Tiers

| | Self-Funded Coup | Petty Tyrant | Supreme Leader | Galactic Emperor |
|---|---|---|---|---|
| Price | $0 | $19/mo, or $15/mo annual ($180/yr) | $99/mo, or $79/mo annual ($948/yr) | from $799/mo, annual ($9,588/yr) |
| Sites | 1 | 1 | 3 | Unlimited |
| Decrees / mo | 1,000 through our relay (you pay vendors) | 300 | 1,500 | 15,000 |
| Beyond limit | Pauses until next month | **Hard stop** (pauses politely) | $0.05 each; default spend cap $50/mo, adjustable | $0.04 each (volume bands by contract) |
| Avatar & voice | Yours (your Perxona + ElevenLabs) | Default avatar, 3 voices | All avatars and voices | + custom voice and avatar (vendor cost passed through, quoted) |
| AI enrichment | 1 run/mo | 2 runs/mo | Unlimited (fair use 30/mo) | Unlimited |
| Exploration behind login | — | — | ✓ | ✓ |
| Action recipes | — | — | ✓ | ✓ |
| Badge | Shown | Shown | Removed | Removed |
| Guardrails | ✓ | ✓ | ✓ | ✓ |
| Support | Community (docs) | Email, 2 working days | Email, 1 working day + onboarding call | Dedicated, SLA by contract |
| SSO, DPA, security review | — | — | — | ✓ |

**Entry offers:**
- **Provisional Government:** a free 14-day trial of Supreme Leader features, 1 site, 100 decrees, hard stop. It starts when the territory is verified and annexed.
- **Founding Regime:** the first 20 regimes on Supreme Leader pay $69/mo for the first 12 months (same limits). They pay nothing until 25 decrees have resolved on their site.
- **Annual discount:** 20% (Petty $15, Supreme $79). Galactic Emperor is annual only.

### 7.3 Gross margin at 100% of the quota
Loaded cost: typical $0.016 and heavy $0.030 per decree. Stripe: 2.9% + $0.30 per charge (annual plans pay one fee a year).

| Tier | Revenue / mo | Variable cost typical | GM typical | Variable cost heavy | GM heavy |
|---|---|---|---|---|---|
| Petty Tyrant monthly | $19.00 | $4.80 + $0.85 Stripe | **70%** | $9.00 + $0.85 | **48%** |
| Petty Tyrant annual | $15.00 | $4.80 + $0.46 | **65%** | $9.00 + $0.46 | **37%** |
| Supreme Leader monthly | $99.00 | $24.00 + $3.17 | **73%** | $45.00 + $3.17 | **51%** |
| Supreme Leader annual | $79.00 | $24.00 + $2.32 | **67%** | $45.00 + $2.32 | **40%** |
| Supreme Leader Founding | $69.00 | $24.00 + $2.30 | **62%** | $45.00 + $2.30 | **31%** (accepted for 20 seats, 12 months) |
| Supreme overage (per decree) | $0.05 | $0.016 | **68%** | $0.030 | **40%** |
| Galactic Emperor | $799.00 | $240 (invoice/ACH) | **70%** | $450 | **44%** |
| Galactic overage | $0.04 | $0.016 | 60% | $0.030 | 25% (renegotiate vendor rates at this scale) |
| Provisional Government (trial, one-off) | $0 | $1.60 | CAC | $3.00 (worst $8.00) | CAC |
| Self-Funded Coup | $0 | ~$0.50/mo Vercel relay + support time | cost centre (badge = distribution) | ~$1.00 | — |

At realistic utilization (about 40–60% of quota), margins are 10–20 points higher.

**Old draft for comparison:** Supreme Leader at $49 with 2,500 decrees costs $40.00 + $1.72 typical (**15%**) and $75.00 heavy (**−56%**). Its $0.02 overage is below heavy cost.

### 7.4 What happens when a free user goes viral
- **Trial:** a hard stop at 100 decrees. Worst case $8 per trial, and every trial is a verified site.
- **Petty Tyrant:** a hard stop at 300. Worst-case exposure is $24 against $19 of revenue, and only if every decree is pathological.
- **Supreme Leader:** overage with a **default spend cap of $50/mo**. Above the cap the companion pauses and we email the owner.
- **Self-Funded Coup:** vendor costs are theirs. Our relay caps at 1,000 decrees/mo, so even if they blow past it our exposure is Vercel only (about $0.0005 per decree).
- **All tiers:** the companion loads the 3D avatar **only when a Citizen opens it** (`data-preinit="off"` by default). Page views never cost Perxona credits.
- **Pause copy:** "The Supreme Leader is resting. Normal service on this site continues as usual." The host site is never affected.

---

## 8. BYOK: the "Self-Funded Coup" tier

### Verdict
**Viable as a tier, and cheap for us. Not shippable today.**
- **Cost to us:** about $0.0005 per decree for the Vercel relay, plus Blob reads. At 1,000 decrees that is about $0.50/site/mo. The real cost is **support time** debugging other people's vendor accounts, so support is community only.
- **Architecture check:** every key is a global environment variable. `api/tts.js` reads `ELEVENLABS_API_KEY`, `lib/stream-agent.js` reads `LLM_API_KEY` and `LLM_BASE_URL`, and `api/config.js` returns `PERXONA_PUB_KEY`. There is no per-site key lookup and no Regime or site-ownership entity. BYOK needs:
  1. Regime accounts and site verification (already required for paid).
  2. An encrypted key vault: AES-256-GCM with a `BYOK_MASTER_KEY` env var, stored in private Blob at `regimes/<id>/keys.json`. It is never returned to the browser.
  3. A `data-site-key` on the snippet and an origin check. `/api/agent`, `/api/tts` and `/api/config` then resolve the keys by site key and fall back to ours only for paid plans.
  4. The Perxona *publishable* key is browser-safe, with its own domain allowlist. BYOK customers put their own domain on **their** allowlist, which removes our manual allowlist step for them.
  5. A BYOK LLM must be OpenAI-compatible and support tool calls. We validate the key with one test call on save.
- **Pricing logic:** the vendor floor for a BYOK customer is ElevenLabs Starter $6 (the free plan is not licensed for commercial use, so check their terms), plus Perxona about $25 (the free plan is 20 credits, which is likely not enough), plus LLM about $0.005 per decree. That is **about $31/mo before the first decree**, against **$19 for Petty Tyrant** with everything handled. The honest comparison sells the paid tier.
- **During early access:** shown on the pricing page as "By invitation. Opens after early access", with the CTA going to `/early-access/?plan=coup`.

### Customer-facing copy (pricing card and disclosure)
**Card**
- Name: `Self-Funded Coup`
- For: `For tinkerers who'd rather run their own supply lines.`
- Price: `$0` / `forever`
- Caption: `You bring the keys. You pay the vendors.`
- Bullets: `1 site` · `Up to 1,000 decrees a month through our relay` · `Your own ElevenLabs voice, Perxona avatar and LLM` · `Confirmation guardrails` · `"Ruled by Be the Dictator" badge` · `Community support (the docs)`
- Ribbon: `By invitation · opens after early access`
- CTA: `Plan a coup` → `/early-access/?plan=coup`

**Disclosure: "The Coup, in nine steps (honestly)"**
> Possible? Yes. Pleasant? Not especially. Here is the whole operation:
> 1. Open an ElevenLabs account and pick a plan that allows commercial use (their Starter plan is $6/month at the time of writing).
> 2. Create an API key limited to text-to-speech, and copy a voice ID you like.
> 3. Open a Perxona account. Their free plan has 20 credits; the paid plan is $25/month at the time of writing.
> 4. Create a Perxona Connect publishable key and add your domain to its allowlist.
> 5. Copy the avatar ID and scene ID you want.
> 6. Open an account with an OpenAI-compatible LLM provider that supports tool calls, add credit, and create a key.
> 7. Paste all of it into your regime's settings. We test each key and tell you which one is wrong.
> 8. Set a spending cap at each of the three vendors, because nobody else is watching them.
> 9. Watch three invoices, three dashboards and three status pages. When one runs dry, your companion goes mute until you notice.
>
> That's roughly $31 a month in vendor plans before your first decree, plus your evenings. **Petty Tyrant is $19 a month and we do all nine steps for you.**

---

## 9. Gated early access and site verification

### 9.1 Subscriptions to renew before 31 Dec 2026
| Vendor | Action | Monthly |
|---|---|---|
| Vercel | Keep **Pro** (the marketing site, waitlist and Blob all need it; Hobby is non-commercial) | $20 |
| ElevenLabs | Drop to **Starter** (150K chars ≈ 1,000 decrees, enough for 5–8 trials). Move up to Creator at 1,000 decrees/mo | $6 |
| Perxona | Keep **$25** and **ask for written metering terms** for Connect/presenter (per session? per minute? does `presentWithAudio` consume credits?) | $25 |
| ai& LLM | Prepay $20 float. Ask whether cached input is discounted; if not, evaluate DeepSeek direct | ~$0 fixed |
| Browserbase | **Cancel paid**, go to the free plan (1 hr is enough for sales calls behind the access code) | $0 |
| Domain + email | keep | ~$10 |
| **Total** | | **≈ $61/mo** |

**If nothing is renewed:** the marketing site, waitlist, video and scan still work. The companion degrades: `localFallback.ts` can run without the LLM, but voice and avatar die. That is acceptable for a "waitlist only" posture, but no trials can run.

### 9.2 What's free during early access
| Surface | Status | Why |
|---|---|---|
| Marketing pages, docs, video | Free, open | no API cost |
| "Scan my site" (`/api/crawl`) | Free, open | Vercel only |
| AI enrichment in the builder | Free, rate-limited to 3 runs per IP per day (engineering) | about $0.025 per run |
| Voice preview in the builder | Free, rate-limited to 20 per IP per day | $0.0025 per click |
| Live demo `/demo/` | **Access code only** | about $0.05–0.25 per visitor |
| Cloud sandbox `/hosted-demo/` | **Access code only** (already) | about $0.10–0.30 per session |
| Companion on the customer's own site | **Verified regimes only**, 14-day trial, 100 decrees | bounded |
| Paid plans | **Not billed** until the meter, rate limits and Perxona terms exist | no meter = no invoice |

### 9.3 The flow ("We verify every territory before annexation")
1. **Petition**: the customer fills in `/early-access/` (email, site URL, plan interest, what Citizens ask for). Stored by `api/waitlist.js`.
2. **Acknowledgement** (automatic, on screen). Title: `Petition received. Your territory is in the queue.` Text: `The Ministry inspects every territory by hand before annexation. Within 3 working days we'll email {email} a verification token and your place in the next cohort. No card, no spam.`
3. **Inspection** (manual, founder). Check that the site is public HTTPS, not adult, gambling, weapons or medical-advice, is mostly English (voice is tuned for en-US), and has controls worth commanding. Reject politely if not.
4. **Proof of ownership** (customer, manual check by us). Use one of: `<meta name="btd-verification" content="TOKEN">` on the homepage; a DNS TXT record `btd-verification=TOKEN`; or a file at `/.well-known/bethedictator.txt` containing `TOKEN`. We check with `curl` or `dig`.
5. **Annexation** (manual, us). Scan and enrich the site, review the site map, add the domain to the Perxona allowlist, and send the snippet with the trial switched on (14 days, 100 decrees).
6. **First-sales verification.** For the first paid regimes, a 15-minute call to watch the companion work on their site. Billing starts only after **25 resolved decrees** *and* the customer's "yes".
7. **Cohorts.** At most **5 territories admitted per week** in January 2027, because verification is manual. Show the reason, not a countdown.

**Email copy (verification token)**
> Subject: Your territory has passed inspection
>
> Good news from the Ministry. {site} looks fit for annexation. To prove it's yours, add one of these, then reply "done":
> • a meta tag on your homepage: `<meta name="btd-verification" content="{token}">`
> • or a DNS TXT record: `btd-verification={token}`
> • or a file at `https://{site}/.well-known/bethedictator.txt` containing `{token}`
> Once we've checked it, we'll scan your site, map it, and send your snippet with a 14-day Provisional Government (100 decrees, no card).

**Rejection copy**
> The Ministry has inspected {site} and can't annex it yet ({reason}). This isn't a judgement on you, only on our current borders. We'll write when they expand.

---

## 10. Demo video recommendation

**Swap every public link to `/demo/` and `/hosted-demo/` for a video.** Each anonymous live session burns paid LLM, TTS and Perxona credits (§3.4), and a launch spike could drain the whole Perxona allowance in minutes. Keep both live surfaces **behind an access code** for sales calls and investors.

- **Keep live:** the homepage **mini demo** (scripted, makes no API calls) and the builder **scan** (crawl only). Keep `/presentation/` too ("How it works" is static, no API calls).
- **Gate:** `/demo/` (loads `operator.js`, so live LLM, TTS and Perxona) and `/hosted-demo/` (Browserbase, already gated). Both get `noindex` and come out of `sitemap.xml`.
- **Video:** a real screen recording of the Nimbus Cloud demo, 60–90 seconds, with burned-in captions plus a `.vtt`, no music bed under the voice. Three decrees: (1) "Turn on dark mode" (single act); (2) "Who have I blocked? Unblock Kenji" (read, then guardrail confirmation, then "yes"); (3) "Switch billing to annual" (a multi-step `do_steps` through a hidden tab). End card: `Your site, operated by voice. Get early access.` Files: `/assets/video/demo.mp4` (H.264, ≤ 12 MB, 1280×720), `/assets/video/demo.webm` (optional), `/assets/video/demo-poster.jpg`, `/assets/video/demo.en.vtt`. `preload="none"`, no autoplay with sound.
- **Placement:** (1) the homepage section `#demo-video` directly after the hero; (2) the pricing page, under the hero, as "See what you're paying for"; (3) the docs quickstart callout; (4) the early-access page beside the form; (5) the nav CTA "Watch demo" → `/#demo-video`.
- **Until the file exists:** the component shows the poster area with the text `The newsreel is still in the edit. Want a live briefing instead?` and a link to `/early-access/?plan=unsure`.

---

## 11. Break-even maths

**Fixed:** about $61/mo (lean stack, §9.1). **Trial burn:** 20 trials/mo × $1.60 typical = $32. **Total to cover: about $93/mo.**

Contribution per regime at 50% quota use (typical cost $0.016 per decree):
- Petty Tyrant monthly: $19 − 150 × $0.016 ($2.40) − $0.85 = **$15.75**
- Supreme Leader monthly: $99 − 750 × $0.016 ($12.00) − $3.17 = **$83.83**
- Founding Regime: $69 − $12.00 − $2.30 = **$54.70**

**Break-even ≈ 2 Founding Regimes ($109) or 1 Supreme Leader + 1 Petty Tyrant ($99.58) or 6 Petty Tyrants ($94.50).**

Growth stack (Perxona enterprise, budgeted at $300, + ElevenLabs Pro $99 + Vercel $20 + $10, ≈ $430/mo + trials $64): break-even ≈ **6 Supreme Leaders**. A ramen target of $3,000 MRR at 70% blended margin ≈ **35 Supreme Leaders**.

Founder time is excluded. Count about 30 minutes of manual verification and annexation per territory. At 5 territories a week, that's about 10 hours a month.

---

## 12. Risks (ranked)

1. **Open paid proxies (critical, before 1 Jan).** `/api/agent` accepts any `system` prompt and messages from any origin, so the internet can use our LLM key as a free chatbot. `/api/tts` is a free ElevenLabs proxy. Cost is unbounded. Mitigation: a fixed server-side prompt template, an origin allowlist per site key, per-IP rate limits, and a daily vendor spend alarm.
2. **Perxona metering unknown, plus `preinit` on every page view.** If Perxona bills per session, cost scales with page views and could be 5–10× everything else combined. Mitigation: `data-preinit="off"` by default, written terms before billing, and a voice-only fallback for Petty Tyrant.
3. **No meter means no billing.** Tiers are promises until a per-site decree counter exists. Mitigation: no paid invoices until the meter ships. The pricing page already says billing isn't on.
4. **Vendor price moves.** Aggregator LLM prices vary 2–4× between sources (§3.2), and the ElevenLabs plan rows were unlabelled. Mitigation: a 60% typical-margin floor gives about 2× headroom. Re-price yearly.
5. **Founding Regime margin at heavy use (31%).** Bounded to 20 regimes × 12 months.
6. **Fallback model cost.** A 5xx on Flash silently moves to `v4-pro` (about 3–4×). Mitigation: alert when fallback exceeds 5% of rounds.
7. **WTP unproven.** No customers and no case studies. Mitigation: the Founding rate plus the 25-resolved-decree guarantee. Watch conversion (council tripwire).
8. **Theme vs trust.** A satirical brand on a billing page. Mitigation: the plain-English "for whom" lines and the honest metering FAQ (§13).

---

## 13. IMPLEMENTATION SPEC

Builders: make exactly these changes. Use the dictator voice only where the copy below uses it. Use no invented customers, logos, stats or testimonials. Follow the stack rules in `docs/launch/PLAN.md` (static HTML/CSS/JS, `/assets/theme.css` tokens, both themes, 375px mobile). Testing: load each changed page once on `http://localhost:3030` with no console errors.

### 13.1 `public/pricing/index.html`
1. **Hero:** keep the eyebrow `Ministry of Revenue & Tribute` and the H1 `Fair tribute for every regime.` Replace the sub-line with: `Every regime starts with a free 14-day Provisional Government. Then stay a Petty Tyrant, rise to Supreme Leader, or stage a Self-Funded Coup with your own keys.`
2. **Decree definition line:** `What is a decree? One request from a visitor, like "turn on invoice emails", however many clicks it takes to carry out. You pay for decrees, not domains or page views.` (unchanged).
3. **Early-access banner:** title `Early access: territories admitted by hand`. Text: `We verify every territory before annexation, and we admit up to 5 a week. Billing is not switched on yet: verified regimes get a free 14-day Provisional Government (100 decrees). The first 20 Supreme Leaders keep a founding rate of $69/mo for 12 months.`
4. **Billing toggle:** labels `Monthly tribute` / `Annual regime` + badge `Save 20%` (unchanged).
5. **Four tier cards in this order** (featured = Supreme Leader, ribbon `Most popular, by decree`):
   - **Self-Funded Coup.** For line: `For tinkerers who'd rather run their own supply lines.` Price `$0` `/ forever`. Caption `You bring the keys. You pay the vendors.` Ribbon (small, muted): `By invitation · opens after early access`. Bullets: `1 site` · `Up to 1,000 decrees / month through our relay` · `Your own ElevenLabs, Perxona and LLM keys` · `Confirmation guardrails` · `"Ruled by Be the Dictator" badge` · `Community support`. CTA `Plan a coup` → `/early-access/?plan=coup`. Under the CTA: a link `See the nine steps` → `#coup-steps`.
   - **Petty Tyrant.** For: `For side projects, personal sites and tiny micronations.` Price `$19` `/ mo` (annual: `$15`, struck-through `$19`). Caption monthly `Billed monthly · 300 decrees included`; annual `Billed annually ($180/yr) · 300 decrees/mo included`. Bullets: `1 site` · `300 decrees / month, then a polite pause` · `Default avatar and 3 voices` · `Confirmation guardrails` · `"Ruled by Be the Dictator" badge` · `Email support`. CTA `Claim your micronation` → `/early-access/?plan=petty`.
   - **Supreme Leader.** For: `For SaaS teams whose users keep losing the settings page.` Price `$99` `/ mo` (annual `$79`, struck-through `$99`). Caption monthly `Billed monthly · 1,500 decrees included`; annual `Billed annually ($948/yr) · 1,500 decrees/mo included`. Bullets: `3 sites` · `1,500 decrees / month, then $0.05 each (you set the cap)` · `All avatars and voices` · `AI enrichment and exploration behind login` · `Action recipes, no badge` · `Onboarding call and email support`. Founding note under the price: `Founding Regime: $69/mo for 12 months, first 20 regimes.` CTA `Seize control` → `/early-access/?plan=supreme`.
   - **Galactic Emperor.** For: `For large regimes with security reviews and a lot of subjects.` Price `From $799` `/ mo`. Caption `Billed annually · 15,000 decrees/mo included`. Bullets: `Unlimited sites` · `15,000 decrees / month, then $0.04 each` · `SSO, security review and DPA` · `Custom voice and avatar (quoted)` · `SLA by contract, dedicated support`. CTA `Summon the Council` → `/early-access/?plan=emperor`.
6. **Video block** directly under the tier cards: heading `See what you're paying for`, sub `90 seconds of a companion obeying real requests on a demo site.` Use the shared video component (§13.9).
7. **Comparison matrix:** columns `Self-Funded Coup | Petty Tyrant | Supreme Leader | Galactic Emperor`. Rows (exact values):
   - Price: `$0` | `$19/mo` | `$99/mo` | `From $799/mo`
   - Sites: `1` | `1` | `3` | `Unlimited`
   - Decrees per month: `1,000 via our relay` | `300` | `1,500` | `15,000`
   - Beyond the limit: `Pauses until next month` | `Pauses politely` | `$0.05 per decree, capped by you` | `$0.04 per decree`
   - Who pays the AI vendors: `You, directly` | `We do` | `We do` | `We do`
   - Avatars and voices: `Your own` | `Default avatar, 3 voices` | `All avatars and voices` | `All, plus custom voice and avatar`
   - AI enrichment: `1 run / month` | `2 runs / month` | `Included` | `Included`
   - Exploration behind login: `—` | `—` | `Included` | `Included`
   - Action recipes: `—` | `—` | `Included` | `Included`
   - "Ruled by Be the Dictator" badge: `Shown` | `Shown` | `Removed` | `Removed`
   - Geneva Convention guardrails: `Included` ×4
   - Support: `Community` | `Email` | `Email + onboarding call` | `Dedicated`
   - SSO, DPA and security review: `—` | `—` | `—` | `Included`
   - SLA: `—` | `—` | `—` | `Contractual SLA`

   **Remove the "Cloud sandbox" row.**
8. **Coup disclosure:** a `<details id="coup-steps">` after the matrix, summary `The Coup, in nine steps (honestly)`. Body: the exact copy in §8 "Disclosure".
9. **FAQ.** Replace the whole list with these Q/As, in this order:
   - `What counts as a decree?` → `One request from a visitor that reaches the companion's brain, however many steps it takes. "Take me to billing and turn on invoice emails" is one decree, even across five screens, and the visitor's "yes" to a confirmation belongs to the same decree. The greeting, garbled audio that never reaches the model, and anything that fails because of our error are not counted.`
   - `What happens when I hit my limit?` → `On Petty Tyrant and the Provisional Government, the companion politely pauses until next month and your site keeps working exactly as before. On Supreme Leader, extra decrees cost $0.05 each up to a monthly cap you set (default $50), then it pauses and we email you. Nobody gets cut off mid-request.`
   - `Why isn't there a free hosted plan?` → `Every decree costs us real money in speech, avatar and AI. A free-for-everyone plan would be paid for by our paying regimes. Instead, every verified regime gets a free 14-day Provisional Government, and the Self-Funded Coup is free forever if you bring your own keys.`
   - `What is the Provisional Government?` → `A free 14-day trial with Supreme Leader features on one site, capped at 100 decrees, no card. It starts once we've verified your territory.`
   - `Why do you verify my site?` → `We annex by hand during early access: we confirm the site is yours, scan and map it, and switch your companion on ourselves. It keeps strangers from running a companion on sites they don't own, and it means your first decree works.`
   - `What is the Self-Funded Coup?` → `A free tier where you plug in your own ElevenLabs, Perxona and LLM keys and pay those vendors directly. It's real, but it's work: see the nine steps above. It opens after early access.`
   - `What is founding pricing?` → `The first 20 regimes on Supreme Leader pay $69 a month for their first 12 months, and nothing at all until their companion has resolved 25 decrees on their site.`
   - `Can I cancel?` → `Yes, any time. Remove the snippet and the companion is gone. Cancelling stops the next billing period. Full terms will be in the Terms before billing starts.`
   - `Will the dictator delete my users' accounts?` → keep the existing answer.
   - `What happens to my visitors' data?` → keep the existing answer.
   - `Which browsers does it work in?` → keep the existing answer.
   - `Do I need a credit card?` → `Not during early access. Billing switches on later, and we'll tell you before it does.`
10. **Bottom CTA:** title `Petition for annexation.` Text: `Leave your email and site. We'll inspect your territory and reply within 3 working days. No card, no spam.` Button `Get early access`.
11. **Meta description:** `Pricing for Be the Dictator, the AI support companion that does the clicking. Free 14-day trial for verified sites, plans from $19/month, metered in decrees.`
12. **Nav/footer:** apply §13.8.

### 13.2 `public/pricing/pricing.js`
Replace the constants and recommender:
```js
const PETTY = { monthly: 19, yearly: 15, included: 300 };
const SUPREME = { monthly: 99, yearly: 79, included: 1500, overage: 0.05 };
const EMPEROR_FROM = 12000; // decrees/mo above which Galactic Emperor ($799, 15,000 incl.) is the better conversation
```
- `recommend(d)`:
  - `d <= 300` → Petty Tyrant at `$PETTY[billing]`, text `about $19 / month` (or `$15` annual).
  - `d <= EMPEROR_FROM` → Supreme Leader, cost `SUPREME[billing] + max(0, d − 1500) × 0.05`, text `about $X / month ($99 + N extra decrees)`.
  - Else → `Galactic Emperor`, text `from $799 / month, billed annually`.
- Captions in `updateBilling`. Supreme: yearly `Billed annually ($948/yr) · 1,500 decrees/mo included`, monthly `Billed monthly · 1,500 decrees included`. Do the same for Petty with ids `petty-price`, `petty-was`, `petty-caption` (add these ids in the HTML): yearly `Billed annually ($180/yr) · 300 decrees/mo included`, monthly `Billed monthly · 300 decrees included`.
- Coup and Emperor prices don't toggle.

### 13.3 `public/pricing/pricing.css`
- The tier grid becomes 4 columns at ≥ 1100px, 2 at ≥ 640px, and 1 below.
- Add a `.tier-ribbon.muted` style for the Coup "By invitation" ribbon.
- Style `details#coup-steps` like the FAQ items.
- Add a `.founding-note` small text style under the Supreme price.

### 13.4 `api/waitlist.js`
- `PLANS` = `new Set(['coup', 'petty', 'supreme', 'emperor', 'unsure'])`.
- Store `status: 'petitioned'` in each record (for the manual verification queue). Nothing else changes.

### 13.5 `public/early-access/index.html`
- **Plan `<select>` options, exact:** `unsure` → `Not sure yet`; `petty` → `Petty Tyrant ($19/mo)`; `supreme` → `Supreme Leader ($99/mo, founding $69)`; `emperor` → `Galactic Emperor (from $799/mo)`; `coup` → `Self-Funded Coup (bring your own keys)`. Preselect from `?plan=`.
- **Pitch list:** replace line 93 with `<b>Founding pricing.</b> The first 20 Supreme Leaders pay $69/mo for 12 months, and nothing until their companion has resolved 25 decrees.` Replace line 96 ("The free tier stays free…") with `<b>A free 14-day Provisional Government.</b> Every verified territory gets 100 decrees on the house, no card.` Add a bullet: `<b>Hand-annexed.</b> We scan and map your site ourselves and switch your companion on for you.`
- **New section above the form**, heading `How annexation works`. An ordered list:
  1. `Petition: tell us your site and what your visitors ask for.`
  2. `Inspection: we review every territory by hand, within 3 working days.`
  3. `Proof of ownership: add a meta tag, DNS record or file we send you.`
  4. `Annexation: we map your site and send your snippet with a 14-day Provisional Government.`

  Note under it: `We admit up to 5 territories a week while verification is manual.`
- **Form:** set `data-success-title="Petition received. Your territory is in the queue."` and `data-success-text="The Ministry inspects every territory by hand. Within 3 working days we'll email you a verification token and your place in the next cohort. No card, no spam."`
- **Meta descriptions (all three):** `Petition for early access to Be the Dictator. Every site is verified by hand, then gets a free 14-day trial and founding pricing.`
- Add the video component (§13.9) beside or below the form, heading `What you're signing up for`.

### 13.6 `public/assets/early-access.js`
- Change the default success title to `Petition received. Your territory is in the queue.` and the default text to `` `The Ministry inspects every territory by hand. Within 3 working days we'll email ${address} a verification token. No card, no spam.` ``

### 13.7 Homepage `public/index.html`
- **Hero quick links** (lines ~127–129): replace all three with:
  - `<a class="btn ghost sm" href="#demo-video">Watch the 90-second demo …arrow icon</a>`
  - `<a class="btn ghost sm" href="/presentation/">How it works</a>`
  - Remove "Open cloud sandbox".
- **New section** `<section class="demo-video-sec" id="demo-video" aria-labelledby="dv-title" data-reveal>` directly after `</header>` (before `#capabilities`). Eyebrow `Newsreel`. H2 `Watch a companion obey.` Sub: `Three real requests on our demo site: a toggle, a guarded unblock that waits for "yes", and a billing change buried two tabs deep.` Then the video component (§13.9), then a CTA row: `Get early access` → `/early-access/`, `See pricing` → `/pricing/`.
- Testimonials stay labelled satire (no change).
- Nav and footer per §13.8.

### 13.8 Canonical chrome (every page using it: `/`, `/pricing/`, `/docs/`, `/use-cases/`, `/manifesto/`, `/changelog/`, `/security/`, `/privacy/`, `/terms/`, `/early-access/`, `/404.html`) and `docs/launch/CHROME.md`
- **Desktop nav CTA:** `<a class="nav-cta" href="/#demo-video">Watch demo</a>` (was `Live demo` → `/demo/`).
- **Mobile menu:** replace `Live demo` and `Cloud sandbox` with one link, `<a href="/#demo-video">Watch demo</a>`.
- **Footer Product column:** `Set up` (/#setup), `Demo video` (/#demo-video), `Pricing`, `Changelog`. **Remove** `Live demo` and `Cloud sandbox`.
- Update `docs/launch/CHROME.md` with the same markup.

### 13.9 Shared video component (`public/assets/pages.css` + `public/assets/chrome.js`)
Markup:
```html
<figure class="demo-video" data-demo-video>
  <video controls preload="none" playsinline poster="/assets/video/demo-poster.jpg">
    <source src="/assets/video/demo.mp4" type="video/mp4">
    <track kind="captions" srclang="en" label="English" src="/assets/video/demo.en.vtt" default>
  </video>
  <figcaption>Recorded on our demo site, Nimbus Cloud. Voice input in Chrome; the companion's replies are generated live.</figcaption>
  <div class="demo-video-fallback" hidden>
    <p>The newsreel is still in the edit. Want a live briefing instead?</p>
    <a class="btn sm" href="/early-access/?plan=unsure">Request a live briefing</a>
  </div>
</figure>
```
- **CSS:** 16:9 box, 2px edge, hard shadow, radius from theme tokens, max-width 960px, centred. The fallback is shown over a theme-coloured poster area.
- **JS in `chrome.js`:** for each `[data-demo-video]`, send `fetch('/assets/video/demo.mp4', {method:'HEAD'})`. If the response is not ok, or on a `<video>` `error` event, hide the `<video>` and unhide `.demo-video-fallback`. It must not throw when elements are missing.
- **Assets:** create the folder `public/assets/video/` with a `README.txt` that says: `Place demo.mp4 (H.264, 1280x720, <=12 MB), demo-poster.jpg (1280x720) and demo.en.vtt here.` Do **not** commit a fake video.

### 13.10 `/demo/` and `/hosted-demo/`
- Add `<meta name="robots" content="noindex">` to both.
- **`/demo/index.html`:** do **not** load `/sdk/operator.js` on page load. Show an overlay card. Title: `This demo runs on real, paid machinery.` Text: `During early access the live demo is open to invited guests. Everyone else gets the newsreel.` Embed the video component, then a form with a single input labelled `Access code` and button `Enter the palace`. On submit, `POST /api/demo-access {code}`. On `{ok:true}`, store `sessionStorage['btd-demo']='1'`, remove the overlay and inject the existing `<script src="/sdk/operator.js" …>` tag with the same `data-*` attributes it has today. On failure, show `That code isn't on the guest list.`
- **New `api/demo-access.js`:** POST `{code}`. Compare it in constant time against env `HOSTED_DEMO_ACCESS_CODE` (reuse it). Return `{ok:true}` or a 401 with `{error:"That code isn't on the guest list."}`. If the env var is unset or shorter than 16 chars, return 503.
- **`/hosted-demo/`:** no change beyond `noindex` (it is already gated).

### 13.11 `public/sitemap.xml`
- Remove the `/demo/` and `/hosted-demo/` `<url>` entries.

### 13.12 `public/docs/index.html`
- **Quickstart callout (around line 131):** replace with `<b>Want to see it first?</b><p>Watch the <a href="/#demo-video">90-second demo</a>. Live demos run on invitation during early access.</p>`
- **FAQ "Can I try it on a site I do not own?" (around line 388):** answer `Not during early access. Every site is verified before the companion is switched on, so you can only install it on sites you own. The <a href="/#demo-video">demo video</a> shows it on our demo site.`
- **FAQ "What does it cost?":** `Plans are metered in Decrees per month: Petty Tyrant $19 (300), Supreme Leader $99 (1,500), Galactic Emperor from $799 (15,000), or a free Self-Funded Coup with your own keys. Every verified site starts with a free 14-day trial. See <a href="/pricing/">pricing</a>.`
- **"Limits" section:** add the bullets `At most 8 model rounds per decree.`, `Spoken replies are capped at 1,200 characters.`, `At most 20 decrees per visitor session and 60 per hour per visitor network.` and `When a plan's decrees run out, the companion pauses politely; your site is unaffected.`
- **New section `#byok`, "Bring your own keys (Self-Funded Coup)"**, added to the sidebar after "Voice and avatar". Content: the nine steps from §8, preceded by `Opens after early access. Your keys are stored encrypted on our servers and never sent to the browser, except the Perxona publishable key, which is designed for browsers.`
- **Avatar-allowlist section:** add a sentence: `On the Self-Funded Coup you add your domain to your own Perxona key's allowlist yourself.`

### 13.13 `public/use-cases/index.html`
- Lines 115 and 140: chip → `Supreme Leader ($99/mo)`.
- Line 141: `Start with a free 14-day Provisional Government to see what visitors ask for. Supreme Leader covers 1,500 decrees a month and the explorer for logged-in pages.`
- Line 165: chip → `Petty Tyrant ($19/mo)`.
- Line 190: chip → `Supreme Leader ($99/mo)`.
- Line 191: `Action recipes for your signature setup flows are a Supreme Leader feature. Simple "where is it" onboarding works on Petty Tyrant.`
- Line 215: chip → `Galactic Emperor (from $799/mo)`.
- Any `/demo/` links (around line 234) → `/#demo-video` with the text `Watch the demo`.

### 13.14 `public/manifesto/index.html`, `public/404.html`, `public/changelog/index.html`
- Body links to `/demo/` → `/#demo-video` (link text `Watch the demo`). Links to `/hosted-demo/` are removed. Chrome per §13.8.
- Changelog: add a top entry dated `17 Dec 2026`: `Pricing: four tiers metered in decrees, a free 14-day Provisional Government for verified sites, and founding pricing for the first 20 Supreme Leaders. The live demo is now by invitation; everyone else gets the newsreel.`

### 13.15 Engineering follow-ups (not this website sprint; record in `docs/launch/PLAN.md` under "Not in this sprint")
1. **Before 1 Jan 2027:** fix the server-side prompt on `/api/agent` (reject a client-supplied `system` that doesn't match the SDK template, or build it server-side), add an origin allowlist, add per-IP limits (60 decrees/hr; TTS 120 requests/hr), and add daily spend alarms at ai& and ElevenLabs.
2. SDK: default `data-preinit` to `off` (`sdk/src/index.ts:173`), so the avatar loads only when a Citizen opens the companion. Add `Cache-Control: s-maxage=600` on `/api/config`.
3. Cache greeting and filler audio per voice (serve from Blob or the CDN).
4. A per-site decree meter (Regime → Site → counter), hard stops per plan, and the pause message `The Supreme Leader is resting. Normal service on this site continues as usual.`
5. The BYOK key vault (§8 architecture). Then Stripe.
6. Get written Perxona metering terms. Re-run §3.3 with the real figure before the first invoice.
