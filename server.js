'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const publicDir = path.join(__dirname, 'public');

app.get('/voice/manifest.json', (req, res, next) => {
  const manifestPath = path.join(publicDir, 'voice', 'manifest.json');
  fs.readFile(manifestPath, 'utf8', (err, raw) => {
    if (err) return next();
    try {
      const man = JSON.parse(raw);
      const first = man && man.files && man.files[0] && man.files[0].parts && man.files[0].parts[0] && man.files[0].parts[0].u;
      const cleanRel = first && !/^https?:/.test(first) ? first.replace(/^\/+/, '') : '';
      const resolved = cleanRel ? path.resolve(path.join(publicDir, 'voice'), cleanRel) : '';
      const voiceRoot = path.resolve(path.join(publicDir, 'voice')) + path.sep;
      man.hasLocal = !!(resolved && resolved.startsWith(voiceRoot) && fs.existsSync(resolved));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(JSON.stringify(man));
    } catch (e) {
      next();
    }
  });
});

app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    }
  }
}));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
