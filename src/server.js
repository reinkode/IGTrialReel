const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { loadConfig } = require('./config');
const { createApp } = require('./app');

const config = loadConfig();
const { app, jobs } = createApp(config);
const tls = config.tlsKeyFile && config.tlsCertFile;
const server = tls
  ? https.createServer({ key: fs.readFileSync(config.tlsKeyFile), cert: fs.readFileSync(config.tlsCertFile) }, app)
  : http.createServer(app);

server.listen(config.port, config.host, () => {
  console.log(`Trial Reels server en ${tls ? 'https' : 'http'}://${config.host}:${config.port}`);
  console.log(`Datos en ${config.dataDir}`);
  jobs.resume();
});
