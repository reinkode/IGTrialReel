// Persistencia en JSON: suficiente para un solo proceso.
const fs = require('node:fs');
const path = require('node:path');

function createStore(file, initial) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let data = initial;
  if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    get data() { return data; },
    save(next = data) {
      data = next;
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
  };
}

module.exports = { createStore };
