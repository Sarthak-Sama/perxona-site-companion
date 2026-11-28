export type RecipeStep = { action: 'click' | 'toggle' | 'fill' | 'select' | 'goto' | 'wait'; target?: string; value?: string; ms?: number };
export type ManifestControl = {
  id: string; label: string; route: string; selector: string;
  revealPath?: string[]; danger?: boolean; role?: string; recipe?: RecipeStep[];
};
export type Manifest = { site: string; routes: { route: string; title: string }[]; controls: ManifestControl[] };
export type ElementInfo = { id: string; label: string; role: string; state?: string; hidden?: boolean; danger?: boolean };
export type PageSummary = { route: string; title: string; headings: string[]; elements: ElementInfo[] };
export type Match = { id: string; label: string; route: string; role?: string; hidden?: boolean; danger?: boolean; where?: string; score: number };
export type ActAction = 'click' | 'toggle' | 'fill' | 'select' | 'highlight';
export type Config = {
  perxonaPubKey: string; region: string; presenterUrl: string; avatarId: string; sceneId: string; perxonaVoiceId?: string;
  voiceMode: 'eleven' | 'perxona'; defaultVoiceId: string; motions: { id: string; name: string; tags?: string[] }[];
};
