'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class TFile {}
class TFolder {}
const notices = [];
const obsidian = {
  TFile, TFolder,
  Plugin: class { registerEvent() {} addCommand() {} addSettingTab() {} },
  PluginSettingTab: class {},
  Notice: class { constructor(message) { notices.push(message); } },
};

const sandbox = {
  module: {},
  require(name) { assert.equal(name, 'obsidian'); return obsidian; },
  window: { requestAnimationFrame: callback => callback() },
};
vm.runInNewContext(fs.readFileSync(__dirname + '/main.js', 'utf8'), sandbox);
const UnreadDot = sandbox.module.exports;

async function load(unread, initialized = true) {
  const events = {};
  const on = (name, callback) => { events[name] = callback; };
  const files = {};
  const fileItems = {};
  for (const path of ['Notes', 'Notes2', 'Empty', 'Notes/a.md', 'Notes2/b.md']) {
    const file = path.endsWith('.md') ? new TFile() : new TFolder();
    file.path = path;
    files[path] = file;
    const marks = new Set();
    const classList = { add: c => marks.add(c), remove: c => marks.delete(c), contains: c => marks.has(c) };
    fileItems[path] = { file, selfEl: { classList } };
  }
  const marked = path => fileItems[path].selfEl.classList.contains('unread-dot-mark');
  const saves = [];
  const plugin = new UnreadDot();
  plugin.loadData = async () => ({ unread, initialized });
  plugin.saveData = async data => saves.push(data);
  plugin.app = {
    vault: { on, getAbstractFileByPath: path => files[path] || null },
    workspace: {
      on,
      onLayoutReady: callback => { events.ready = callback; },
      getLeavesOfType: () => [{ view: { fileItems } }],
    },
  };
  await plugin.onload();
  assert.equal(saves.length, 0);
  await events.ready();
  return { events, files, marked, saves };
}

async function test() {
  const live = ['Notes/a.md', 'Notes2/b.md'];
  const { events, files, marked, saves } = await load([...live, 'Empty/x.md', 'Empty/sub/y.md']);
  assert.equal(saves.length, 1);
  assert.deepEqual([...saves[0].unread], live);
  assert.ok(!marked('Empty') && marked('Notes') && marked('Notes/a.md'));
  assert.equal((await load(live)).saves.length, 0);
  const first = await load(['Empty/missing.md'], false);
  assert.equal(first.saves.length, 1);
  assert.ok(first.saves[0].initialized && first.saves[0].unread.length === 0);

  // A missing descendant must also be cleared independently of startup cleanup.
  events.create(Object.assign(new TFile(), { path: 'Notes/sub/gone.md' }));
  let click;
  const item = { setTitle() { return this; }, setIcon() { return this; }, onClick(fn) { click = fn; } };
  events['file-menu']({ addItem: build => build(item) }, files.Notes);
  await click();
  assert.deepEqual(notices, ['Unread Dot: marked 2 notes as read']);
  assert.deepEqual([...saves.at(-1).unread], ['Notes2/b.md']);
  assert.ok(!marked('Notes') && !marked('Notes/a.md'));
  assert.ok(marked('Notes2') && marked('Notes2/b.md'));

  events.delete(files['Notes2/b.md']);
  assert.ok(!marked('Notes2'));
  console.log('PASS startup pruning and saves, folder cleanup and count, live dots, Notes2 isolation, delete refresh');
}

test().catch(error => { console.error(error); process.exitCode = 1; });
