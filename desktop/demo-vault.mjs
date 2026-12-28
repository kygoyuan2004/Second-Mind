import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertNoReparseTraversal, isInsidePath } from '../platform/private-storage.mjs';
import { authorizeVault } from './preferences.mjs';

export const demoFolder = 'Second-Mind-Demo';
export const demoFiles = Object.freeze(['投机解码.md', '首字延迟.md', 'KV Cache.md']);

export async function readDemoNotes() {
  return Promise.all(demoFiles.map(async name => {
    const file = new URL('./review-notes/zh/' + name, import.meta.url);
    const info = await lstat(file);
    if (!info.isFile() || info.size > 8192) throw new Error('Invalid sample note ' + name);
    const text = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    return { name, text };
  }));
}

// Only the first-run directory picker calls this. Create a new, narrowly scoped
// Vault. Never import its parent, merge an existing folder or remove user files.
export async function createDemoVault(selectedParent, { stateRoot }) {
  await assertNoReparseTraversal(selectedParent);
  const parent = await realpath(selectedParent);
  const target = path.join(parent, demoFolder);
  if (!(await lstat(parent)).isDirectory() || parent === path.parse(parent).root ||
      isInsidePath(stateRoot, target) || isInsidePath(target, stateRoot)) {
    throw new Error('请选择普通文件夹，例如“文档”，不要选择磁盘根目录或软件数据目录。');
  }
  // A newly installed app may not know about the user's other Obsidian vaults.
  for (let folder = parent; folder !== path.dirname(folder); folder = path.dirname(folder)) {
    const marker = await lstat(path.join(folder, '.obsidian')).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw new Error('无法检查所选位置。请选择有读写权限的普通文件夹。', { cause: error });
    });
    if (marker) throw new Error('这里已在一个 Obsidian 库中。请选择该库以外的文件夹。');
  }
  const notes = await readDemoNotes();
  try {
    await mkdir(target, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(demoFolder + ' 已存在，未改动任何文件。请选择其他位置，或直接打开已有的示例库。');
    throw new Error('无法创建示例库。请选择可写的文件夹。', { cause: error });
  }
  try {
    await assertNoReparseTraversal(target);
    for (const { name, text } of notes) {
      await writeFile(path.join(target, name), text, { flag: 'wx', mode: 0o600 });
    }
    await mkdir(path.join(target, '.obsidian'), { mode: 0o700 });
  } catch (error) {
    throw new Error('示例库未能完整写入。请检查新建的 ' + demoFolder + ' 文件夹和可用空间。', { cause: error });
  }
  return authorizeVault(target, [], { stateRoot });
}
