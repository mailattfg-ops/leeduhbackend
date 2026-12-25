// Writes the API contract to openapi.json and the route table in docs/API.md. The frontend generates its types from a copy of openapi.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { openApiDocument } from '../src/openapi/document.ts';

const document = openApiDocument();
writeFileSync('openapi.json', `${JSON.stringify(document, null, 2)}\n`);
const rows = Object.entries(document.paths ?? {}).flatMap(([path, methods]) => Object.entries(methods as Record<string, { summary?: string }>).map(([method, { summary }]) => `| ${method.toUpperCase()} | \`${path}\` | ${summary ?? ''} |`));
const table = '| Method | Path | Purpose |\n|---|---|---|\n';
const guide = readFileSync('docs/API.md', 'utf8');
writeFileSync('docs/API.md', `${guide.slice(0, guide.indexOf(table))}${table}${rows.join('\n')}\n`);
console.log('openapi.json and docs/API.md written');
process.exit(0);
