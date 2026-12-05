import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('../', import.meta.url));
const zip = new JSZip();
const workshop = zip.folder('servo-workshop');

async function add(relative, archivePath = relative) {
  workshop.file(archivePath, await readFile(path.join(root, relative)));
}

async function addDirectory(relative, filter) {
  for (const item of await readdir(path.join(root, relative), {withFileTypes: true})) {
    const entry = relative + '/' + item.name;
    if (!filter(item.name)) continue;
    if (item.isDirectory()) await addDirectory(entry, filter);
    else if (item.isFile()) await add(entry);
  }
}

await addDirectory('dist', name => name !== 'downloads');
await addDirectory('firmware/servo-workshop', name => !['build', 'sdkconfig', 'sdkconfig.old', '__pycache__'].includes(name));
for (const name of await readdir(path.join(root, 'scripts'))) {
  if (/^(?:serve|flash-station|station-.*)\.mjs$/.test(name)) await add('scripts/' + name);
}
await add('src/control.mjs');
await add('启动烧录工作台.cmd');
await add('docs/FLASH_WORKSHOP.md', 'README.md');

const destination = path.join(root, 'dist', 'downloads');
await mkdir(destination, {recursive: true});
await writeFile(path.join(destination, 'servo-workshop.zip'), await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'}));
