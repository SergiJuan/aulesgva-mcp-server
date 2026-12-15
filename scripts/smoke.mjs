// Live smoke test: spawns the built server over stdio and calls read-only tools.
// Usage: node scripts/smoke.mjs [tool [jsonArgs]]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
  command: 'node',
  args: ['dist/index.js'],
  env: { ...process.env },
  stderr: 'inherit',
});
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);
const [, , tool, args] = process.argv;
if (!tool) {
  const { tools } = await client.listTools();
  console.log(tools.length, 'tools');
  for (const t of tools) console.log(' ', t.name, t.annotations?.readOnlyHint ? '' : '[write]');
  const { prompts } = await client.listPrompts();
  console.log(prompts.length, 'prompts:', prompts.map((p) => p.name).join(', '));
} else {
  const r = await client.callTool({ name: tool, arguments: args ? JSON.parse(args) : {} });
  for (const c of r.content) console.log(c.type === 'text' ? c.text.slice(0, 3500) : `[${c.type}]`);
  if (r.isError) console.log('(isError)');
}
await client.close();
