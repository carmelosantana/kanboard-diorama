// Renders the README's scene API reference from Assets/js/lib/api-manifest.json.
//   node Test/js/api-reference.cjs --write   # rewrite the block in README.md
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const START = '<!-- api:start (generated from Assets/js/lib/api-manifest.json; node Test/js/api-reference.cjs --write) -->';
const END = '<!-- api:end -->';
const cell = (text) => String(text).replace(/\|/g, '\\|');

function render() {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'Assets/js/lib/api-manifest.json'), 'utf8'));
    const rows = manifest.map(({signature, doc, example}) =>
        `| \`${cell(signature)}\` | ${cell(doc)} | ${example ? '`' + cell(example) + '`' : ''} |`);
    return [START, '| Call | What it does | Example |', '| --- | --- | --- |', ...rows, END].join('\n');
}

function readmeBlock(readme) {
    const start = readme.indexOf(START);
    const end = readme.indexOf(END);
    return start === -1 || end === -1 ? null : readme.slice(start, end + END.length);
}

if (require.main === module && process.argv.includes('--write')) {
    const file = path.join(ROOT, 'README.md');
    const readme = fs.readFileSync(file, 'utf8');
    const block = readmeBlock(readme);
    if (block === null) throw new Error('README.md has no api block markers');
    fs.writeFileSync(file, readme.replace(block, render()));
}

module.exports = {render, readmeBlock, ROOT};
