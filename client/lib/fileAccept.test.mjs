// Run: node lib/fileAccept.test.mjs
import assert from 'node:assert';
import { isAllowedFile } from './fileAccept.js';

const pdf = { 'application/pdf': ['.pdf'] };
assert(isAllowedFile({ name: 'A.PDF', type: '' }, pdf));
assert(isAllowedFile({ name: 'no-extension', type: 'application/pdf' }, pdf));
assert(!isAllowedFile({ name: 'photo.png', type: 'image/png' }, pdf));
assert(isAllowedFile({ name: 'x', type: 'image/gif' }, { 'image/*': ['.png'] }));
assert(isAllowedFile({ name: 'anything', type: '' }, undefined));
console.log('ok');
