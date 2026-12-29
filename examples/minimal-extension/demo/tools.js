// A page that exposes WebMCP tools. This is the provider side: the extension only consumes these tools.
const status = document.getElementById('status');
const list = document.getElementById('todos');
const todos = ['Try the side panel'];

function render() {
  list.replaceChildren(
    ...todos.map((text) => {
      const li = document.createElement('li');
      li.textContent = text;
      return li;
    }),
  );
}
render();

const schema = (properties, required = []) => ({ type: 'object', properties, required });

/** Registers a tool with the new API of Chrome 162+ if there is one, else with `document.modelContext`. */
async function register({ name, execute, effect, ...about }) {
  if (window.toolManager) {
    const naturalLanguageProperties = { ...about, annotations: { effectHint: effect } };
    await window.toolManager.registerTool({ name, execute, naturalLanguageProperties });
  } else {
    const annotations = { readOnlyHint: effect === 'none', consequentialHint: effect === 'consequential' };
    await document.modelContext.registerTool({ name, execute, ...about, annotations });
  }
}

if (!window.toolManager && !document.modelContext) {
  status.textContent =
    'WebMCP is not available here. Start Chrome with --enable-features=WebMCP (see the example README).';
} else {
  const tools = [
    {
      name: 'list_todos',
      title: 'List to-dos',
      description: 'Returns the to-do items shown on the page.',
      inputSchema: schema({}),
      outputSchema: schema({ todos: { type: 'array', items: { type: 'string' } } }),
      effect: 'none',
      execute: () => ({ todos }),
    },
    {
      name: 'add_todo',
      title: 'Add a to-do',
      description: 'Adds an item to the to-do list.',
      inputSchema: schema({ text: { type: 'string', description: 'The item to add.' } }, ['text']),
      outputSchema: schema({ added: { type: 'string' }, count: { type: 'number' } }),
      effect: 'modifies',
      execute: ({ text }) => {
        if (typeof text !== 'string' || !text.trim()) throw new Error('`text` must be a non-empty string.');
        todos.push(text.trim());
        render();
        return { added: text.trim(), count: todos.length };
      },
    },
    {
      name: 'clear_todos',
      title: 'Clear all to-dos',
      description: 'Removes every item from the list. Cannot be undone.',
      inputSchema: schema({}),
      outputSchema: schema({ removed: { type: 'number' } }),
      effect: 'consequential',
      execute: () => {
        const removed = todos.splice(0).length;
        render();
        return { removed };
      },
    },
  ];
  for (const tool of tools) await register(tool);
  status.textContent = `Registered ${tools.length} WebMCP tools: ${tools.map((t) => t.name).join(', ')}.`;
}
