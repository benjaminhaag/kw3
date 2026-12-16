import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const manifest = require.resolve('yjs/package.json');
const { version } = JSON.parse(readFileSync(manifest, 'utf8'));

if (version !== '13.6.33') {
    throw new Error(`Recheck BE-05 before upgrading Yjs (installed ${version})`);
}

const anchor = '  const nextClock = getState(store, ownClientID);';
// Yjs replays deletions before it removes the undo stack's insertions.
// A concurrent nesting edit can put the live group before the tombstone
// used by redoItem as its insertion anchor.
const fix = `  // BE-05: restore the BlockNote content node before its live child group.
  if (item.parentSub === null && parentType.nodeName === 'blockContainer' &&
      item.content.type?.nodeName && item.content.type.nodeName !== 'blockGroup') {
    let group = null;
    for (let child = parentType._first; child !== null; child = child.right) {
      if (child.deleted || isDeleted(itemsToDelete, child.id)) continue;
      if (group !== null || child.content.type?.nodeName !== 'blockGroup') {
        group = null;
        break;
      }
      group = child;
    }
    if (group !== null) {
      left = group.left;
      right = group;
    }
  }
`;

for (const name of ['yjs.mjs', 'yjs.cjs']) {
    const file = join(dirname(manifest), 'dist', name);
    const source = readFileSync(file, 'utf8');
    if (source.includes(fix + anchor)) continue;
    if (source.split(anchor).length !== 2) throw new Error(`Unexpected redoItem in ${file}`);
    writeFileSync(file, source.replace(anchor, fix + anchor));
}
