#!/usr/bin/env node
// Display the default development state paths; this command does not change them.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const userData = path.join(root, '.dev-data', 'userData');
console.log(`dev data root  ${path.join(root, '.dev-data')}`);
console.log(`  userData     ${userData}`);
console.log(`  runtime      ${path.join(userData, 'runtime')}`);
console.log(`  env file     ${path.join(userData, 'runtime.env')}`);
