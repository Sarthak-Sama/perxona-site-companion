// Client-tool schemas in OpenAI function-calling format (CONTRACT §3). Plain ESM, no deps: imported by the server and the SDK.
const str = (description) => ({ type: 'string', description });
const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

export const TOOL_SCHEMAS = [
  fn('get_page', 'Snapshot of the current page: route, title, headings and up to 80 interactive elements with ids, labels, state, hidden and danger flags. Call when you need to see what is on screen.'),
  fn('find', 'Search the whole site (every page, view and control in the manifest, plus the live DOM) for things matching a query, including controls hidden in tabs, accordions and modals. Returns matching controls and matching views (pages, tabs, accordions, dialogs). Call this before guessing where something is.',
    { query: str('What to look for, e.g. "blocked accounts", "dark mode", "annual billing"') }, ['query']),
  fn('go_to', 'Navigate to a route or view on this site (e.g. "#/settings/privacy" or a view id). Returns the new page summary.',
    { route: str('Route or view id from find/site_map/get_page results, e.g. "#/billing"') }, ['route']),
  fn('act', 'Perform one action on an element. Automatically navigates to its page, opens hidden tabs/accordions/modals containing it, highlights it, then acts. Destructive actions return NEEDS_CONFIRMATION: then ask the user out loud and call again with confirmed=true only after they say yes.', {
    target: str('Element id from find/get_page (e.g. "unblock-kenji" or "op12"), or its exact label'),
    action: { type: 'string', description: 'click | toggle | fill | select | highlight', enum: ['click', 'toggle', 'fill', 'select', 'highlight'] },
    value: str('Text to type for fill, or option label/value for select. Empty otherwise.'),
    confirmed: { type: 'boolean', description: 'true only after the user explicitly said yes to this exact destructive action' },
  }, ['target', 'action']),
  fn('do_steps', 'Run several act steps in ONE call (no round-trip between them). Runs sequentially, auto-navigating and revealing hidden controls. Stops at the first destructive step with NEEDS_CONFIRMATION, returning {done, pending:{index,label}, remaining}: ask the user, then call do_steps again with "remaining" as steps. Use for any task of more than one action, after finding the ids you need.', {
    steps: {
      type: 'array',
      description: 'Ordered steps to run',
      items: {
        type: 'object',
        properties: {
          target: str('Element id from find/get_page, or its exact label'),
          action: { type: 'string', enum: ['click', 'toggle', 'fill', 'select', 'highlight'] },
          value: str('Text for fill, or option for select (optional)'),
        },
        required: ['target', 'action'],
      },
    },
  }, ['steps']),
  fn('site_map', 'Browse the site structure. With no view: the top-level pages. With a view id (from the site map in your instructions, find results or a previous site_map): its sub-views (tabs, accordions, dialogs) and the controls inside it. Use to drill down when unsure where something is.',
    { view: str('View id or title; empty for the top level') }),
  fn('read', 'Read the visible text of a region (e.g. a list, table or card) so you can answer questions about it. Reveals it first if hidden.',
    { target: str('Element/section id or label to read; empty for the main content') }),
  fn('run_recipe', 'Run an owner-defined multi-step recipe from the manifest by id.',
    { id: str('Recipe/control id'), confirmed: { type: 'boolean', description: 'true only after the user said yes' } }, ['id']),
];

export default TOOL_SCHEMAS;
