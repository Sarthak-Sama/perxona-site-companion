// OpenAI function-format schemas for the client-side tools the agent loop can call.
// Executed in the browser by sdk/src/tools.ts; the server (api/agent.js) only forwards these to the LLM.
const str = (description) => ({ type: 'string', description });
const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

export const TOOL_SCHEMAS = [
  fn('get_page', 'Snapshot of the current page: route, title, headings and up to 80 interactive elements with ids, labels, state, hidden and danger flags. Call when you need to see what is on screen.'),
  fn('find', 'Search the whole site (manifest of every page plus the live DOM) for controls or sections matching a query, including ones hidden in tabs, accordions and modals. ALWAYS call this before guessing where something is.', { query: str('What to look for, e.g. "blocked accounts", "dark mode", "annual billing"') }, ['query']),
  fn('go_to', 'Navigate to a route on this site (e.g. "#/settings/privacy"). Returns the new page summary.', { route: str('Route from find/get_page results, e.g. "#/billing"') }, ['route']),
  fn('act', 'Perform an action on an element. Automatically navigates to its page, opens hidden tabs/accordions/modals containing it, highlights it, then acts. Destructive actions return NEEDS_CONFIRMATION: then ask the user out loud and call again with confirmed=true only after they say yes.', {
    target: str('Element id from find/get_page (e.g. "unblock-kenji" or "op12"), or its exact label'),
    action: { type: 'string', description: 'click | toggle | fill | select | highlight', enum: ['click', 'toggle', 'fill', 'select', 'highlight'] },
    value: str('Text to type for fill, or option label/value for select. Empty otherwise.'),
    confirmed: { type: 'boolean', description: 'true only after the user explicitly said yes to this exact destructive action' },
  }, ['target', 'action']),
  fn('read', 'Read the visible text of a region (e.g. a list, table or card) so you can answer questions about it. Reveals it first if hidden.', { target: str('Element/section id or label to read; empty for the main content') }),
  fn('run_recipe', 'Run an owner-defined multi-step recipe from the manifest by id.', { id: str('Recipe/control id'), confirmed: { type: 'boolean', description: 'true only after the user said yes' } }, ['id']),
];
