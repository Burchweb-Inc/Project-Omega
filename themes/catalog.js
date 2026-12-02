const fs = require('node:fs');
const path = require('node:path');
const { safeThemePayload } = require('./routes');

const REQUIRED_PROPERTIES = [
  '--theme-name',
  '--theme-description',
  '--theme-artist',
  '--theme-background',
  '--theme-text',
  '--theme-surface',
  '--theme-accent'
];

function splitDeclarations(source) {
  const declarations = [];
  let quote = '';
  let start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === quote && source[index - 1] !== '\\') quote = '';
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ';') {
      declarations.push(source.slice(start, index));
      start = index + 1;
    }
  }
  if (quote) throw new Error('Theme CSS contains an unclosed string.');
  declarations.push(source.slice(start));
  return declarations;
}

function parseCatalogFile(filePath) {
  const filename = path.basename(filePath);
  const source = fs.readFileSync(filePath, 'utf8');
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rootBlocks = [...withoutComments.matchAll(/:root\s*\{([^{}]*)\}/gi)];
  if (rootBlocks.length !== 1) {
    throw new Error(`${filename} must contain exactly one :root block.`);
  }
  if (withoutComments.replace(rootBlocks[0][0], '').trim()) {
    throw new Error(`${filename} may only contain its :root theme declaration.`);
  }

  const properties = new Map();
  for (const declaration of splitDeclarations(rootBlocks[0][1])) {
    if (!declaration.trim()) continue;
    const separator = declaration.indexOf(':');
    if (separator < 0) throw new Error(`${filename} contains an invalid CSS declaration.`);
    const property = declaration.slice(0, separator).trim();
    const value = declaration.slice(separator + 1).trim();
    if (!REQUIRED_PROPERTIES.includes(property) || !value || properties.has(property)) {
      throw new Error(`${filename} contains an unsupported or duplicate theme property: ${property}`);
    }
    properties.set(property, value.replace(/^(['"])(.*)\1$/, '$2'));
  }

  const missing = REQUIRED_PROPERTIES.filter((property) => !properties.has(property));
  if (missing.length) throw new Error(`${filename} is missing required properties: ${missing.join(', ')}`);

  const payload = safeThemePayload({
    name: properties.get('--theme-name'),
    description: properties.get('--theme-description'),
    palette: {
      background: properties.get('--theme-background'),
      text: properties.get('--theme-text'),
      surface: properties.get('--theme-surface'),
      accent: properties.get('--theme-accent')
    }
  });
  if (!payload) throw new Error(`${filename} has invalid theme metadata or colors.`);

  return {
    ...payload,
    artistName: properties.get('--theme-artist').slice(0, 60) || 'LockIn',
    catalogSource: filename
  };
}

function readCatalog(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^[a-z0-9][a-z0-9-]{0,50}\.css$/.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((entry) => ({
      id: `catalog-${entry.name.slice(0, -4)}`,
      ...parseCatalogFile(path.join(directory, entry.name))
    }));
}

function syncCatalog(themeModel, directory) {
  const themes = readCatalog(directory);
  for (const theme of themes) {
    const existing = themeModel.get(theme.id);
    const seededTheme = {
      ...theme,
      artistId: 'lockin-catalog',
      status: 'approved',
      wallpaper: '',
      styles: {}
    };
    if (existing && Object.keys(seededTheme).every((key) => JSON.stringify(existing[key]) === JSON.stringify(seededTheme[key]))) {
      continue;
    }
    themeModel.save(seededTheme);
  }
  return themes.length;
}

module.exports = { readCatalog, syncCatalog };
