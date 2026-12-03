// Generates the typed TypeScript client for the Airbag program from the Anchor IDL
// that `anchor build` writes, into clients/airbag/src/generated.
// Run after any change to the program's interface: npm run codegen

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFromRoot } from 'codama';
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor';
import { renderVisitor } from '@codama/renderers-js';

const idlPath = fileURLToPath(new URL('../target/idl/airbag.json', import.meta.url));
const packageFolder = fileURLToPath(new URL('../clients/airbag', import.meta.url));

const codama = createFromRoot(rootNodeFromAnchor(JSON.parse(readFileSync(idlPath, 'utf8'))));
await codama.accept(renderVisitor(packageFolder, { erasableSyntax: true }));
console.log(`client written to ${packageFolder}/src/generated`);
