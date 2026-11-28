export type RecipeStep = { action: 'click' | 'toggle' | 'fill' | 'select' | 'goto' | 'wait'; target?: string; value?: string; ms?: number };
export type ManifestControl = {
  id: string; label: string; route: string; selector: string;
  revealPath?: string[]; danger?: boolean; role?: string; recipe?: RecipeStep[];
  keywords?: string[];   // enrichment (CONTRACT §7): <=6 user phrasings, important controls only
};
export type Manifest = { site: string; routes: { route: string; title: string }[]; controls: ManifestControl[] };
// Manifest v2 / site graph (CONTRACT §7)
export type ViewKind = 'page' | 'tab' | 'accordion' | 'dialog' | 'drawer' | 'menu' | 'section';
export type View = {
  id: string;            // stable slug, e.g. "settings-privacy/safety/blocked-accounts"
  kind: ViewKind;
  route: string;         // page route that contains it ("#/settings/privacy" or "/pricing")
  title: string;         // human title (tab/accordion/dialog label or page h1)
  parent?: string;       // parent view id (pages have none)
  path: string[];        // opener control ids to click, in order, starting from the route (empty for pages)
  summary?: string;      // <=140 chars: headings + key text
  desc?: string;         // enrichment: <=100 chars, what you can do here
  keywords?: string[];   // enrichment: 6-12 synonyms / user phrasings
  tasks?: string[];      // enrichment: 2-4 example user requests
};
export type ManifestV2 = {
  version: 2;
  site: string;
  generatedBy: 'static' | 'explorer';
  routes: { route: string; title: string }[];
  views: View[];
  controls: (ManifestControl & { view: string })[];   // view = id of the innermost view containing it
  enrichedAt?: string;   // ISO time of /api/enrich
  unvisited?: string[];  // same-origin path routes the explorer could not enter without a full page load
};
/** What the SDK holds at runtime: a v1 manifest, or a v2 one (views present). */
export type LoadedManifest = Manifest & { version?: 2; generatedBy?: 'static' | 'explorer'; views?: View[] };
export type ElementInfo = { id: string; label: string; role: string; state?: string; hidden?: boolean; danger?: boolean };
export type PageSummary = { route: string; title: string; headings: string[]; elements: ElementInfo[] };
export type Match = { id: string; label: string; route: string; role?: string; hidden?: boolean; danger?: boolean; where?: string; view?: string; score: number };
export type ActAction = 'click' | 'toggle' | 'fill' | 'select' | 'highlight';
export type Config = {
  perxonaPubKey: string; region: string; presenterUrl: string; avatarId: string; sceneId: string; perxonaVoiceId?: string;
  voiceMode: 'eleven' | 'perxona'; defaultVoiceId: string; personality?: string; motions: { id: string; name: string; tags?: string[] }[];
};
