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

if (!document.modelContext) {
  status.textContent =
    'WebMCP is not available here. Start Chrome with --enable-features=WebMCP (see the example README).';
} else {
  const tools = [
    {
      name: 'list_todos',
      title: 'List to-dos',
      description: 'Returns the to-do items shown on the page.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => ({ todos }),
    },
    {
      name: 'add_todo',
      title: 'Add a to-do',
      description: 'Adds an item to the to-do list.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: 'The item to add.' } },
        required: ['text'],
      },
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
      inputSchema: { type: 'object', properties: {} },
      annotations: { consequentialHint: true },
      execute: () => {
        const removed = todos.splice(0).length;
        render();
        return { removed };
      },
    },
  ];
  for (const tool of tools) await document.modelContext.registerTool(tool);
  status.textContent = `Registered ${tools.length} WebMCP tools: ${tools.map((t) => t.name).join(', ')}.`;
}
