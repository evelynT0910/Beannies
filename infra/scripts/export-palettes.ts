import fs from 'node:fs';
import path from 'node:path';

const src = path.resolve(process.cwd(), 'apps/web/src/data/brand-palettes.json');
const dst = path.resolve(process.cwd(), 'services/compute/app/models/brand_palettes.json');
const mardSrc = path.resolve(process.cwd(), 'apps/web/src/data/MARD.json');
const mardDst = path.resolve(process.cwd(), 'services/compute/app/models/mard_sets.json');

fs.copyFileSync(src, dst);
fs.copyFileSync(mardSrc, mardDst);
console.log(`exported palettes -> ${dst}`);
console.log(`exported mard sets -> ${mardDst}`);
