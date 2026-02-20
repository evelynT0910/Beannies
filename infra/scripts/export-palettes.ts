import fs from 'node:fs';
import path from 'node:path';

const src = path.resolve(process.cwd(), 'apps/web/src/data/brand-palettes.json');
const dst = path.resolve(process.cwd(), 'services/compute/app/models/brand_palettes.json');

fs.copyFileSync(src, dst);
console.log(`exported palettes -> ${dst}`);

