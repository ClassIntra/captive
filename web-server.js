const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

// ============================================================
// Config
//   reader.config.json (next to this file, optional):
//     { "port": 9110,
//       "html": "D:\\...\\Resources\\else\\index.html",
//       "site": "auto" | "http://192-168-40-73.nip.io:9001",
//       "sitePort": 9001 }
//   "auto" derives <this machine's LAN IP> + sitePort at request time,
//   so each captive host serves its own reader without editing the
//   synced index.html (ClassIntra is a Syncthing receive-only folder).
// ============================================================

const DEFAULT_HTML = 'D:\\NetWork\\Integration\\ClassIntra\\Resources\\else\\index.html';
const DEFAULT_SITE_PORT = 9001;
const CONFIG_FILE = path.join(__dirname, 'reader.config.json');

const config = { port: 9110, html: DEFAULT_HTML, site: '', sitePort: DEFAULT_SITE_PORT };
try {
  if (fs.existsSync(CONFIG_FILE)) {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf-8').replace(/^\uFEFF/, '');
    Object.assign(config, JSON.parse(raw));
  }
} catch (err) {
  console.error(`[WebServer] bad reader.config.json: ${err.message}`);
}

const PORT = Number(process.env.CAPTIVE_WEB_PORT || config.port || 9110);
const HTML_PATH = config.html || DEFAULT_HTML;
const SITE = String(config.site || '').trim();
const SITE_PORT = Number(config.sitePort || DEFAULT_SITE_PORT);

function detectLanIP() {
  const skip = (ip) =>
    ip.startsWith('192.168.137.') || ip.startsWith('169.254.') ||
    ip.startsWith('127.') || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
  const candidates = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      if (addr.family !== 'IPv4' && addr.family !== 4) continue;
      if (skip(addr.address)) continue;
      candidates.push({ address: addr.address, preferred: addr.address.startsWith('192.168.') ? 0 : addr.address.startsWith('10.') ? 1 : 2 });
    }
  }
  candidates.sort((a, b) => a.preferred - b.preferred);
  return candidates.length ? candidates[0].address : null;
}

function resolveSite() {
  if (!SITE) return '';
  if (SITE.toLowerCase() !== 'auto') return SITE;
  const ip = detectLanIP();
  if (!ip) return '';
  return `http://${ip.replace(/\./g, '-')}.nip.io:${SITE_PORT}`;
}

function readHtml() {
  const html = fs.readFileSync(HTML_PATH, 'utf-8');
  const site = resolveSite();
  if (!site) return html;
  return html.replace(/(const\s+DEFAULT_SITE\s*=\s*')[^']*(')/, (m, a, b) => a + site + b);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
};

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  // Serve the HTML for all routes (SPA-style)
  if (url === '/' || url === '/index.html' || !path.extname(url)) {
    try {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(readHtml());
    } catch (err) {
      res.writeHead(500);
      res.end('Internal Server Error: ' + err.message);
    }
    return;
  }

  // Try to serve static files relative to the HTML file's directory
  const staticDir = path.dirname(HTML_PATH);
  const filePath = path.join(staticDir, url);

  // Prevent path traversal
  if (!filePath.startsWith(staticDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(fs.readFileSync(filePath));
    } else {
      // Fallback to HTML for unknown paths
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readHtml());
    }
  } catch (err) {
    res.writeHead(404);
    res.end('Not Found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[WebServer] Listening on http://0.0.0.0:${PORT}`);
  console.log(`[WebServer] Serving: ${HTML_PATH}`);
  console.log(`[WebServer] Site override: ${resolveSite() || '(none)'}`);
});

server.on('error', (err) => {
  console.error(`[WebServer] Error: ${err.message}`);
  process.exit(1);
});