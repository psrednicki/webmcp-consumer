// A page that exposes WebMCP tools. Every tab is its own list (`?list=Work`), so you can tell the tabs apart.
const name = new URLSearchParams(location.search).get('list') ?? 'Home';
const todos = [`First item of ${name}`];
document.title = `To-do: ${name}`;
document.querySelector('h1').textContent = `To-do: ${name}`;

function render() {
  document
    .getElementById('todos')
    .replaceChildren(...todos.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
}
render();

const tools = [
  {
    name: 'list_todos',
    title: 'List to-dos',
    description: 'Returns the to-do items of this list.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    // `visibility` shows that the tool ran while the tab was in the background.
    execute: () => ({ list: name, todos, visibility: document.visibilityState }),
  },
  {
    name: 'add_todo',
    title: 'Add a to-do',
    description: 'Adds an item to this list.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The item to add.' } },
      required: ['text'],
    },
    execute: ({ text }) => {
      if (typeof text !== 'string' || !text.trim()) throw new Error('`text` must be a non-empty string.');
      todos.push(text.trim());
      render();
      return { list: name, count: todos.length };
    },
  },
  {
    name: 'export_todos',
    title: 'Export (slow)',
    description: 'Exports the list. Takes a few seconds, so you can cancel it.',
    inputSchema: { type: 'object', properties: { seconds: { type: 'number', default: 10 } } },
    annotations: { readOnlyHint: true },
    execute: ({ seconds = 10 }, { signal }) =>
      new Promise((resolve, reject) => {
        const status = document.getElementById('status');
        status.textContent = 'Exporting…';
        const timer = setTimeout(() => {
          status.textContent = 'Exported.';
          resolve({ list: name, exported: todos.length });
        }, seconds * 1000);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          status.textContent = 'Export cancelled.';
          reject(signal.reason);
        });
      }),
  },
];

const status = document.getElementById('status');
if (document.modelContext) {
  for (const tool of tools) await document.modelContext.registerTool(tool);
  status.textContent = `Registered ${tools.length} WebMCP tools: ${tools.map((tool) => tool.name).join(', ')}.`;
} else {
  status.textContent = 'WebMCP is not available here. See the README of the example.';
}
