// Writes the API contract to openapi.json. The frontend generates its types from a copy of this file.
import { writeFileSync } from 'node:fs';
import { openApiDocument } from '../src/openapi/document.ts';

writeFileSync('openapi.json', `${JSON.stringify(openApiDocument(), null, 2)}\n`);
console.log('openapi.json written');
process.exit(0);
