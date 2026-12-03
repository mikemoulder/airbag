// Generates the typed TypeScript client for the Airbag program from the Anchor IDL
// that `anchor build` writes, into clients/airbag/src/generated.
// Run after any change to the program's interface: npm run codegen

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFromRoot } from 'codama';
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor';
import { renderVisitor } from '@codama/renderers-js';

const idlPath = fileURLToPath(new URL('../target/idl/airbag.json', import.meta.url));
const packageFolder = fileURLToPath(new URL('../clients/airbag', import.meta.url));

const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
const codama = createFromRoot(rootNodeFromAnchor(idl));
await codama.accept(renderVisitor(packageFolder, { erasableSyntax: true }));

// Codama only ships error messages in development bundles. The app shows the program's
// own words to users in production too, so the table is written out separately.
const rows = idl.errors.map((e) => `  ${e.code}: { name: ${JSON.stringify(e.name)}, message: ${JSON.stringify(e.msg)} },`);
writeFileSync(
  `${packageFolder}/src/errors.ts`,
  [
    '// Written by scripts/codegen.mjs from the program IDL. Do not edit.',
    '',
    'export const AIRBAG_ERRORS: Readonly<Record<number, { name: string; message: string }>> = {',
    ...rows,
    '};',
    '',
  ].join('\n'),
);
console.log(`client written to ${packageFolder}/src/generated and src/errors.ts`);
