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

// Aviso si otros usuarios del servidor pueden leer el .env.
const envFile = path.join(__dirname, '..', '.env');
if (process.platform !== 'win32' && fs.existsSync(envFile) && fs.statSync(envFile).mode & 0o077) {
  console.warn('AVISO: otros usuarios pueden leer .env. Ejecuta: chmod 600 .env');
}

server.listen(config.port, config.host, () => {
  console.log(`Trial Reels server en ${tls ? 'https' : 'http'}://${config.host}:${config.port}`);
  console.log(`Datos en ${config.dataDir}`);
  jobs.resume();
});
