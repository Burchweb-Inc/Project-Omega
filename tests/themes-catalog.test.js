const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const ejs = require('ejs');
const createThemeModel = require('../themes/model');
const { readCatalog, syncCatalog } = require('../themes/catalog');

const themeSource = (name, background = '#f2ead8') => `/* artist instructions */\n:root {
  --theme-name: "${name}";
  --theme-description: "A considered palette; made for study.";
  --theme-artist: "LockIn";
  --theme-background: ${background};
  --theme-text: #26332c;
  --theme-surface: #fbfaf5;
  --theme-accent: #71856a;
}`;

test('catalog discovers CSS themes and safely refreshes their seeded records', (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-theme-catalog-'));
  const db = new Database(':memory:');
  const themeModel = createThemeModel(db);
  themeModel.init();
  context.after(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(directory, 'paper-study.css'), themeSource('Paper Study'));
  fs.writeFileSync(path.join(directory, 'ignored.txt'), 'not a theme');
  assert.deepEqual(readCatalog(directory).map((theme) => theme.id), ['catalog-paper-study']);
  assert.equal(syncCatalog(themeModel, directory), 1);
  assert.equal(syncCatalog(themeModel, directory), 1);
  assert.equal(themeModel.all().length, 1);
  assert.equal(themeModel.get('catalog-paper-study').status, 'approved');
  assert.equal(themeModel.get('catalog-paper-study').artistName, 'LockIn');
  assert.equal(themeModel.get('catalog-paper-study').description, 'A considered palette; made for study.');

  fs.writeFileSync(path.join(directory, 'paper-study.css'), themeSource('Paper Study Revised', '#e7dcc8'));
  syncCatalog(themeModel, directory);
  assert.equal(themeModel.get('catalog-paper-study').name, 'Paper Study Revised');
  assert.equal(themeModel.get('catalog-paper-study').palette.background, '#e7dcc8');
});

test('built-in theme CSS files are discovered from the catalog folder', () => {
  const themes = readCatalog(path.join(__dirname, '../public/themes'));
  assert.deepEqual(themes.map((theme) => theme.name), [
    'After Hours',
    'Citrus Grove',
    'Field Notes',
    'Kiln Light',
    'Tidepool'
  ]);
});

test('catalog rejects invalid theme source rather than silently skipping it', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lockin-theme-invalid-'));
  try {
    fs.writeFileSync(path.join(directory, 'unsafe.css'), themeSource('Unsafe', 'url(https://invalid.test)'));
    assert.throws(() => readCatalog(directory), /invalid theme metadata or colors/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('marketplace template renders the live palette and artist customization control', async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../views/partials/themes.ejs'), {
    marketplaceThemes: [{
      id: 'catalog-field-notes',
      artistId: 'lockin-catalog',
      artistName: 'LockIn',
      name: 'Field Notes',
      description: 'Warm paper and soft moss.',
      palette: { background: '#f2ead8', text: '#26332c', surface: '#fbfaf5', accent: '#71856a' }
    }],
    activeThemeId: 'catalog-field-notes',
    artistMode: true,
    users: []
  });
  assert.match(html, /Set the tone\./);
  assert.match(html, /--theme-background:#f2ead8/);
  assert.match(html, /aria-label="Palette: background, surface, text, and accent colors"/);
  assert.match(html, /Currently in use/);
  assert.match(html, /Make an artist copy/);
});
