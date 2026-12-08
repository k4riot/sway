import test from 'node:test';
import assert from 'node:assert/strict';
import { rankFiles, fileScore } from '../ui/js/fuzzy.js';

const files = ['src/main.rs', 'src/residency.rs', 'src/renderer/resize.rs', 'tests/residency.rs', 'README.md', 'docs/residency-notes.md'];

test('file names beat folders, exact beats partial', () => {
  assert.equal(rankFiles(files, 'main.rs')[0], 'src/main.rs');
  assert.deepEqual(rankFiles(files, 'residency').slice(0, 2).sort(), ['src/residency.rs', 'tests/residency.rs']);
  assert.equal(rankFiles(files, 'tests/res')[0], 'tests/residency.rs');
  assert.ok(fileScore('src/renderer/resize.rs', 'srr') > 0);
  assert.equal(fileScore('README.md', 'zzz'), 0);
  assert.equal(rankFiles(files, '').length, files.length);
});
