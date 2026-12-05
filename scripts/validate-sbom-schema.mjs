import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const [directory, document] = process.argv.slice(2);
if (!directory || !document) throw new Error('Expected schema directory and SBOM path');
const require = createRequire(import.meta.url);
// Use the exact already-locked Ajv 8 package. No new dependency or global install.
const Ajv = require(resolve('node_modules/.pnpm/ajv@8.20.0/node_modules/ajv'));
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
const read = (name) => JSON.parse(readFileSync(join(directory, name), 'utf8'));
ajv.addSchema(read('spdx.schema.json'));
ajv.addSchema(read('jsf-0.82.schema.json'));
const validate = ajv.compile(read('bom-1.6.schema.json'));
const bom = JSON.parse(readFileSync(document, 'utf8'));
if (bom.specVersion !== '1.6' || !validate(bom))
  throw new Error('CycloneDX 1.6 schema validation failed: ' + JSON.stringify(validate.errors));
console.log('Official CycloneDX 1.6 JSON Schema validation passed');
