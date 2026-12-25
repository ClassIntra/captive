/**
 * Hotspot HTTPS Redirect Service
 *
 * Features:
 *   1. DNS server (UDP 53) — intercepts ClassStudy resource domains -> hotspot host IP
 *   2. HTTPS reverse proxy (TCP 443) — TLS termination -> localhost:9110
 *
 * Requires Administrator privileges (bind ports 53 and 443)
 */

'use strict';

const dgram = require('dgram');
const https = require('https');
const http = require('http');
const net = require('net');
const dns = require('dns');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// ============================================================
// Config
// ============================================================
const CONFIG = {
  // 支持多个域名拦截
  // 只拦截班级资料（com.iflytek.classstudy）的资源域名；
  // 不再劫持 spark.changyan.com / ai.changyan.com / www.wjx.cn
  interceptDomains: ['download.cycore.cn', 'bj.download.cycore.cn'],
  // 命中这些 Host 时：不按原路径转发，一律改写成 /，即直接回阅读器首页
  // （班级资料资源域名走 443 透传，不在这里导阅读器）
  readerHosts: [],
  // 下载劫持（按路径返回 ./downloads 里的文件；命中时优先于 readerHosts）
  downloadHosts: [],
  // 这些 Host 的 443 不做 TLS 终止，而是按 SNI 透传到真实服务器。
  // 平板装不了 CA，App 内严格 TLS 一旦被本地证书拦截就是 certificate unknown，
  // 资源下载会直接失败（「资源预览失败」）。透传后资源能正常从真实 CDN 加载，
  // 同时 80 端口的明文资源替换不受影响（DNS 仍指向本机）。
  passthroughHosts: ['bj.download.cycore.cn', 'download.cycore.cn'],
  // 把未命中的 DNS 查询也写日志（排查设备在访问哪些域名用；日常关闭，否则日志增长很快）
  logForwardedQueries: false,
  hotspotIP: '192.168.137.1',
  dnsPort: 53,
  httpsPort: 443,
  upstreamDNS: '223.5.5.5',
  targetHost: 'localhost',
  targetPort: 9110,
  certDir: path.join(__dirname, 'certs'),
};

const CERT_PATH = path.join(CONFIG.certDir, 'cert.pem');
const KEY_PATH = path.join(CONFIG.certDir, 'key.pem');

// ============================================================
// DNS packet utilities
// ============================================================

/**
 * Parse domain name from DNS query packet
 */
function parseDNSName(buf, offset) {
  const labels = [];
  let jumped = false;
  let jumpOffset = offset;
  let pos = offset;

  while (buf[pos] !== 0) {
    // Check for compression pointer
    if ((buf[pos] & 0xC0) === 0xC0) {
      const pointer = ((buf[pos] & 0x3F) << 8) | buf[pos + 1];
      if (!jumped) {
        jumpOffset = pos + 2;
      }
      pos = pointer;
      jumped = true;
    } else {
      const len = buf[pos];
      labels.push(buf.toString('utf8', pos + 1, pos + 1 + len).toLowerCase());
      pos += len + 1;
    }
  }

  if (!jumped) {
    jumpOffset = pos + 1;
  }

  return { name: labels.join('.'), offset: jumpOffset };
}

/**
 * Build DNS A-record response packet
 */
function buildDNSResponse(requestBuf, ipAddress) {
  const response = Buffer.alloc(requestBuf.length + 16);

  requestBuf.copy(response, 0, 0, requestBuf.length);

  // Flags: QR=1(response), OPCODE=0, AA=0, TC=0, RD=1
  response[2] = 0x81;
  response[3] = 0x80; // RA=1, Z=0, RCODE=0(no error)

  // Answer count = 1
  response[6] = 0x00;
  response[7] = 0x01;

  // Find end of question section
  const { offset: questionEnd } = parseDNSName(requestBuf, 12);
  const answerOffset = questionEnd + 4; // skip QTYPE(2) + QCLASS(2)

  // Build answer section
  let pos = answerOffset;
  // Name pointer to question domain (offset 12)
  response[pos++] = 0xC0;
  response[pos++] = 0x0C;

  // TYPE: A = 0x0001
  response[pos++] = 0x00;
  response[pos++] = 0x01;

  // CLASS: IN = 0x0001
  response[pos++] = 0x00;
  response[pos++] = 0x01;

  // TTL: 300 seconds
  response[pos++] = 0x00;
  response[pos++] = 0x00;
  response[pos++] = 0x01;
  response[pos++] = 0x2C;

  // RDLENGTH: 4
  response[pos++] = 0x00;
  response[pos++] = 0x04;

  // RDATA: IP address
  const octets = ipAddress.split('.').map(Number);
  response[pos++] = octets[0];
  response[pos++] = octets[1];
  response[pos++] = octets[2];
  response[pos++] = octets[3];

  return response.slice(0, pos);
}

// ============================================================
// DNS Server
// ============================================================

function createDNSServer() {
  const server = dgram.createSocket('udp4');
  const upstreamAddr = CONFIG.upstreamDNS;
  const upstreamPort = 53;

  server.on('error', (err) => {
    console.error(`[DNS] Server error: ${err.message}`);
    if (err.code === 'EADDRINUSE') {
      console.error('[DNS] Port 53 is in use. Run as Administrator first.');
    }
  });

  server.on('message', async (msg, rinfo) => {
    try {
      const { name } = parseDNSName(msg, 12);

      // 检查是否需要拦截；阅读器跳转子域 t<端口>-<主机>.spark.changyan.com 仍需解析到本机
      // （只放行跳转子域，spark.changyan.com 主站不再劫持）
      const shouldIntercept = JUMP_HOST_RE.test(name) || CONFIG.interceptDomains.some(domain =>
        name === domain || name.endsWith('.' + domain)
      );

      if (shouldIntercept) {
        // Intercepted - return hotspot IP
        const response = buildDNSResponse(msg, CONFIG.hotspotIP);
        server.send(response, rinfo.port, rinfo.address, (err) => {
          if (!err) {
            console.log(`[DNS] HIT  ${name} -> ${CONFIG.hotspotIP}  (from ${rinfo.address})`);
          }
        });
      } else {
        // 可选：未命中劫持的查询也记一笔，排查"设备到底在访问哪些域名"用（比如定位下载地址）
        if (CONFIG.logForwardedQueries) {
          console.log(`[DNS] FWD  ${name}  (from ${rinfo.address})`);
        }
        // Forward to upstream DNS
        const upstreamSocket = dgram.createSocket('udp4');
        const timeout = setTimeout(() => {
          upstreamSocket.close();
        }, 5000);

        upstreamSocket.on('message', (upMsg) => {
          clearTimeout(timeout);
          server.send(upMsg, rinfo.port, rinfo.address, (err) => {
            if (err) console.error(`[DNS] Forward response failed: ${err.message}`);
          });
          upstreamSocket.close();
        });

        upstreamSocket.on('error', (err) => {
          clearTimeout(timeout);
          upstreamSocket.close();
          console.error(`[DNS] Upstream error: ${err.message}`);
        });

        upstreamSocket.send(msg, upstreamPort, upstreamAddr, (err) => {
          if (err) {
            clearTimeout(timeout);
            upstreamSocket.close();
            console.error(`[DNS] Forward failed: ${err.message}`);
          }
        });
      }
    } catch (err) {
      // Ignore unparseable packets
    }
  });

  server.on('listening', () => {
    const addr = server.address();
    console.log(`[DNS] Listening on ${addr.address}:${addr.port}`);
    console.log(`[DNS] Intercept rules:`);
    CONFIG.interceptDomains.forEach(domain => {
      console.log(`[DNS]   *.${domain} -> ${CONFIG.hotspotIP}`);
    });
    console.log(`[DNS] Upstream: ${CONFIG.upstreamDNS}`);
  });

  return server;
}

// ============================================================
// TLS SNI 透传（装不了 CA 的设备用）
//
// 从 ClientHello 里解析 SNI。返回：
//   undefined —— 数据还不完整，继续攒
//   null      —— 不是 ClientHello 或没有 SNI
//   string    —— SNI 主机名（小写）
// ============================================================
function parseClientHelloSni(buf) {
  if (buf.length < 5) return undefined;
  if (buf[0] !== 0x16) return null; // 不是 TLS handshake record
  const recLen = buf.readUInt16BE(3);
  if (buf.length < 5 + recLen) return undefined;
  let p = 5;
  if (buf[p] !== 0x01) return null; // 不是 ClientHello
  const hsLen = (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
  if (buf.length < 5 + 4 + hsLen) return undefined;
  p += 4 + 2 + 32; // handshake type+len, version, random
  if (p >= buf.length) return null;
  const sidLen = buf[p]; p += 1 + sidLen;
  if (p + 2 > buf.length) return null;
  const csLen = buf.readUInt16BE(p); p += 2 + csLen;
  if (p + 1 > buf.length) return null;
  const compLen = buf[p]; p += 1 + compLen;
  if (p + 2 > buf.length) return null;
  const extLen = buf.readUInt16BE(p); p += 2;
  const end = Math.min(buf.length, p + extLen);
  while (p + 4 <= end) {
    const type = buf.readUInt16BE(p);
    const len = buf.readUInt16BE(p + 2);
    p += 4;
    if (type === 0) { // server_name
      if (p + 2 > end) return null;
      const listLen = buf.readUInt16BE(p);
      let q = p + 2;
      const listEnd = Math.min(end, q + listLen);
      while (q + 3 <= listEnd) {
        const nt = buf[q];
        const nl = buf.readUInt16BE(q + 1);
        if (nt === 0 && q + 3 + nl <= listEnd) {
          return buf.toString('ascii', q + 3, q + 3 + nl).toLowerCase();
        }
        q += 3 + nl;
      }
      return null;
    }
    p += len;
  }
  return null;
}

// 透传目标解析：本机 DNS 把域名劫持成了 192.168.137.1，必须用上游 DNS 查真实 IP
const passthroughDnsCache = new Map();
let passthroughResolver = null;
function resolvePassthroughIP(host, cb) {
  const c = passthroughDnsCache.get(host);
  if (c && c.exp > Date.now()) return cb(null, c.ip);
  try {
    if (!passthroughResolver) {
      passthroughResolver = new dns.Resolver();
      passthroughResolver.setServers([CONFIG.upstreamDNS]);
    }
  } catch (e) {
    return cb(e);
  }
  passthroughResolver.resolve4(host, (err, addrs) => {
    if (err || !addrs || !addrs.length) return cb(err || new Error('no A record'));
    passthroughDnsCache.set(host, { ip: addrs[0], exp: Date.now() + 60000 });
    cb(null, addrs[0]);
  });
}

function isPassthroughHost(host) {
  const h = String(host || '').toLowerCase();
  return CONFIG.passthroughHosts.some(p => h === p || h.endsWith('.' + p));
}

// ============================================================
// HTTPS Reverse Proxy
// ============================================================

// 全屏 iframe 跳转子域：阅读器页面（https）用 iframe 打开跳转目标时，
// http 目标直接嵌会被浏览器当混合内容拦掉，于是统一改写成
//   https://t<端口>-<主机名里的点换成两个减号>.spark.changyan.com
// 例：http://192-168-40-73.nip.io:9001/x
//   → https://t9001-192-168-40-73--nip--io.spark.changyan.com/x
// 本服务按 SNI 解析回 http://<主机>:<端口> 反代，并剥掉目标站的
// X-Frame-Options / CSP frame-ancestors，iframe 才能全屏嵌入。
// （与 index.html 里的 jumpFrameUrl() 约定一致，改动需两边同步）
const JUMP_HOST_RE = /^t(\d{1,5})-([a-z0-9-]+)\.spark\.changyan\.com$/i;

function parseJumpServername(servername) {
  const m = JUMP_HOST_RE.exec(servername || '');
  if (!m) return null;
  const port = parseInt(m[1], 10);
  if (port < 1 || port > 65535) return null;
  // 标签里的两个减号是编码后的点（原主机名含 "--" 的情况阅读器侧已拒绝编码）
  let host = m[2].toLowerCase().replace(/--/g, '.');
  // nip.io 的 IP 型域名（点是原样、IP 段内是减号）本地直接换算，断外网也能反代
  const nip = /^(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})\.nip\.io$/.exec(host);
  if (nip) host = nip[1] + '.' + nip[2] + '.' + nip[3] + '.' + nip[4];
  return { host: host, port: port };
}

// 跳转目标嵌进 https iframe 后，页面里注入的 window.__WS_PORT__="10001" 会让
// WebSocket 走 wss://…:10001 —— 10001 是明文端口，TLS 握手必失败。这里把注入值
// 改写成 443，让 WS 也走本代理的 443 升级通道（配合 upgrade 里的端口回退）。
// 只动 HTML、且页面确实注入了该变量时才改写，其它响应原样通过。
function rewriteJumpHtml(raw, headers) {
  const enc = String(headers['content-encoding'] || '').toLowerCase();
  let text;
  if (enc === 'gzip' || enc === 'x-gzip') text = zlib.gunzipSync(raw).toString('utf8');
  else if (enc === 'deflate') text = zlib.inflateSync(raw).toString('utf8');
  else if (enc === 'br') text = zlib.brotliDecompressSync(raw).toString('utf8');
  else text = raw.toString('utf8');

  if (text.indexOf('window.__WS_PORT__=') < 0) return { body: raw, headers: headers };

  const body = Buffer.from(
    text.replace(/window\.__WS_PORT__="\d+"/g, 'window.__WS_PORT__="443"'),
    'utf8'
  );
  delete headers['content-encoding'];          // 改写后统一按明文发
  delete headers['transfer-encoding'];
  headers['content-length'] = String(body.length);
  return { body: body, headers: headers };
}

// 明文 HTTP 资源替换钩子：由 main() 装配（它需要 downloads/ 目录、替换文件等）。
// 443 端口也用它——已装 CA 的设备如果走 https 请求同一批资源路径，同样回替换文件，
// 而不是回阅读器 HTML（图片位置变成破图）。
let plainResHook = null;

function createHTTPSProxy() {
  let tlsOptions;
  try {
    tlsOptions = {
      cert: fs.readFileSync(CERT_PATH),
      key: fs.readFileSync(KEY_PATH),
    };
    console.log(`[TLS] Certificate loaded: ${CERT_PATH}`);
  } catch (err) {
    console.error(`[TLS] Failed to load certificate: ${err.message}`);
    console.error('[TLS] Run cert generation first.');
    process.exit(1);
  }

  const proxy = https.createServer(tlsOptions, (clientReq, clientRes) => {
    // 下载域名：这里只记录完整 URL（排查/替换用），暂不代理上游
    const reqHost = String(clientReq.headers.host || '').split(':')[0].toLowerCase();
    const isDownloadHost = CONFIG.downloadHosts.some(h => reqHost === h || reqHost.endsWith('.' + h));
    if (isDownloadHost) {
      console.log(`[DL] ${clientReq.method} ${reqHost}${clientReq.url}  (from ${clientReq.socket.remoteAddress})  ua=${clientReq.headers['user-agent'] || '-'}`);
      let responded = false;
      const reply = (code, body) => { if (responded) return; responded = true; clientRes.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); clientRes.end(body); };
      if (!clientRes.headersSent) reply(404, 'not found');
      return;
    }
    // 明文资源替换：https 请求到同一批资源路径时也回替换图/视频（否则图片位置是阅读器 HTML）
    if (plainResHook && plainResHook(reqHost, clientReq.url, clientReq, clientRes)) return;
    // SNI 决定上游：t<端口>-<主机> 子域 → 原跳转目标；其余 → 阅读器后端
    const isReaderHost = CONFIG.readerHosts.some(h => reqHost === h || reqHost.endsWith('.' + h));
    const proxyPath = isReaderHost ? '/' : clientReq.url;
    if (isReaderHost) {
      console.log(`[READER] ${clientReq.method} https://${reqHost}${clientReq.url} -> 阅读器 /  (from ${clientReq.socket.remoteAddress})  ua=${clientReq.headers['user-agent'] || '-'}`);
    }
    const jump = parseJumpServername(clientReq.socket.servername);
    const options = {
      hostname: jump ? jump.host : CONFIG.targetHost,
      port: jump ? jump.port : CONFIG.targetPort,
      path: proxyPath,
      method: clientReq.method,
      headers: {
        ...clientReq.headers,
        'X-Forwarded-For': clientReq.socket.remoteAddress,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': clientReq.headers.host || CONFIG.targetDomain,
      },
    };

    console.log(
      `[HTTPS] ${clientReq.method} host=${clientReq.headers.host || '-'} ${clientReq.url}  (from ${clientReq.socket.remoteAddress})  ua=${clientReq.headers['user-agent'] || '-'}` +
        (jump ? `  [jump -> http://${jump.host}:${jump.port}]` : '')
    );

    // Track if we've already sent a response to prevent double-send
    let responded = false;
    const respond = (statusCode, body) => {
      if (responded) return;
      responded = true;
      if (!clientRes.headersSent) {
        clientRes.writeHead(statusCode, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      clientRes.end(body);
    };

    const proxyReq = http.request(options, (proxyRes) => {
      const jumpHtml =
        jump &&
        proxyRes.statusCode === 200 &&
        /text\/html/i.test(String(proxyRes.headers['content-type'] || ''));

      if (jumpHtml) {
        // 跳转 HTML 先缓冲：剥防嵌入头 + 改写 WS 端口，再一次发出
        const chunks = [];
        proxyRes.on('data', (c) => chunks.push(c));
        proxyRes.on('error', (err) => {
          console.error(`[HTTPS] Response stream error: ${err.message}`);
          clientRes.destroy();
        });
        proxyRes.on('end', () => {
          if (responded) return;
          responded = true;
          try {
            const headers = { ...proxyRes.headers };
            // 跳转目标是嵌进 iframe 的：防嵌入响应头剥掉，否则 SAMEORIGIN 会拦白屏
            delete headers['x-frame-options'];
            delete headers['content-security-policy'];
            delete headers['content-security-policy-report-only'];
            const { body, headers: outHeaders } = rewriteJumpHtml(Buffer.concat(chunks), headers);
            clientRes.writeHead(proxyRes.statusCode, outHeaders);
            clientRes.end(body);
          } catch (err) {
            console.error(`[HTTPS] Jump HTML rewrite failed: ${err.message}`);
            if (!clientRes.headersSent) clientRes.writeHead(500);
            clientRes.end();
          }
        });
        return;
      }

      // Forward response status and headers
      if (!responded) {
        responded = true;
        const headers = { ...proxyRes.headers };
        if (jump) {
          // 跳转目标是嵌进 iframe 的：防嵌入响应头剥掉，否则 SAMEORIGIN 会拦白屏
          delete headers['x-frame-options'];
          delete headers['content-security-policy'];
          delete headers['content-security-policy-report-only'];
        }
        clientRes.writeHead(proxyRes.statusCode, headers);
      }
      // Pipe response body, with error handling
      proxyRes.on('error', (err) => {
        console.error(`[HTTPS] Response stream error: ${err.message}`);
        clientRes.destroy();
      });
      proxyRes.pipe(clientRes);
    });

    // Handle proxy request errors (ECONNREFUSED, ECONNRESET, etc.)
    proxyReq.on('error', (err) => {
      console.error(`[HTTPS] Backend unreachable: ${err.message}`);
      respond(502, `Backend service unavailable: ${err.message}`);
    });

    // Handle client errors (disconnect, timeout, etc.)
    clientReq.on('error', (err) => {
      console.error(`[HTTPS] Client request error: ${err.message}`);
      proxyReq.destroy();
    });

    clientRes.on('error', (err) => {
      console.error(`[HTTPS] Client response error: ${err.message}`);
      proxyReq.destroy();
    });

    // Pipe client request body to backend
    clientReq.pipe(proxyReq);
  });

  // WebSocket upgrade support
  proxy.on('upgrade', (clientReq, clientSocket, head) => {
    const jump = parseJumpServername(clientReq.socket.servername);
    // 跳转目标的 WebSocket 常在「HTTP 端口 +1000」（ClassIntra：9001 → 10001）。
    // 页面里注入的 __WS_PORT__ 已被改写成 443，升级请求因此落到本端口：
    // 先按原端口试，被拒再回退 +1000；阅读器路由只用配置端口。
    const ports = jump
      ? [jump.port, jump.port + 1000].filter((p, i, a) => p <= 65535 && a.indexOf(p) === i)
      : [CONFIG.targetPort];

    console.log(
      `[HTTPS] WS upgrade ${clientReq.url}` +
        (jump ? `  [jump -> http://${jump.host}:${ports.join(' or ')}]` : '')
    );

    let currentReq = null;
    clientSocket.on('error', (err) => {
      console.error(`[HTTPS] WS client socket error: ${err.message}`);
      if (currentReq) currentReq.destroy();
    });

    const tryUpgrade = (idx) => {
      const options = {
        hostname: jump ? jump.host : CONFIG.targetHost,
        port: ports[idx],
        path: clientReq.url,
        method: clientReq.method,
        headers: {
          ...clientReq.headers,
          'X-Forwarded-For': clientReq.socket.remoteAddress,
          'X-Forwarded-Proto': 'https',
        },
      };

      const proxyReq = http.request(options);
      currentReq = proxyReq;

      proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
        // Handle WebSocket stream errors (most likely during backend restart)
        clientSocket.on('error', (err) => {
          console.error(`[HTTPS] WS client error: ${err.message}`);
          proxySocket.destroy();
        });
        proxySocket.on('error', (err) => {
          console.error(`[HTTPS] WS backend error: ${err.message}`);
          clientSocket.destroy();
        });

        clientSocket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
            Object.keys(proxyRes.headers)
              .map((k) => `${k}: ${proxyRes.headers[k]}`)
              .join('\r\n') +
            '\r\n\r\n'
        );
        clientSocket.pipe(proxySocket).pipe(clientSocket);
      });

      // 上游不接受升级、回了普通响应：还有备选端口就换一个，否则原样转给客户端
      proxyReq.on('response', (res) => {
        if (idx + 1 < ports.length) {
          console.log(`[HTTPS] WS port ${ports[idx]} answered ${res.statusCode}, trying ${ports[idx + 1]}`);
          res.resume();
          tryUpgrade(idx + 1);
          return;
        }
        const lines = [`HTTP/1.1 ${res.statusCode} ${res.statusMessage || ''}`.trim()];
        for (const k of Object.keys(res.headers)) lines.push(`${k}: ${res.headers[k]}`);
        clientSocket.write(lines.join('\r\n') + '\r\n\r\n');
        res.pipe(clientSocket);
      });

      proxyReq.on('error', (err) => {
        if (idx + 1 < ports.length) {
          console.log(`[HTTPS] WS port ${ports[idx]} refused (${err.message}), trying ${ports[idx + 1]}`);
          tryUpgrade(idx + 1);
          return;
        }
        console.error(`[HTTPS] WS proxy error: ${err.message}`);
        clientSocket.end();
      });

      proxyReq.end();
    };

    tryUpgrade(0);
  });

  proxy.on('listening', () => {
    const addr = proxy.address();
    console.log(`[HTTPS] Listening on ${addr.address}:${addr.port}`);
    console.log(`[HTTPS] Target: http://${CONFIG.targetHost}:${CONFIG.targetPort}`);
  });

  return proxy;
}

// ============================================================
// Main
// ============================================================

function main() {
  console.log('');
  console.log('================================================');
  console.log('  Hotspot HTTPS Redirect Service');
  console.log('  Intercept domains:');
  CONFIG.interceptDomains.forEach(domain => {
    console.log(`    - https://${domain}`);
  });
  console.log(`  Target: localhost:${CONFIG.targetPort}`);
  console.log('================================================');
  console.log('');

  const dnsServer = createDNSServer();
  dnsServer.bind(CONFIG.dnsPort, '0.0.0.0', () => {
    console.log(`[DNS] Bound 0.0.0.0:${CONFIG.dnsPort}`);
  });

  const httpsProxy = createHTTPSProxy();
  // TLS 握手失败也记录：能看出设备是否拒绝我们的自签证书（以及它要访问的 SNI）
  httpsProxy.on('tlsClientError', (err, tlsSocket) => {
    console.log(`[TLS-FAIL] sni=${tlsSocket && tlsSocket.servername || '-'}  ${err && err.message}  (from ${tlsSocket && tlsSocket.remoteAddress || '?'})`);
  });

  // 443 前置分流：读 ClientHello 的 SNI，命中 passthroughHosts 就原样透传到真实服务器，
  // 其余交给上面的 httpsProxy 做 TLS 终止（阅读器 / 跳转子域）。
  const tlsFront = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), 10000);
    const cleanup = () => { clearTimeout(timer); socket.removeListener('data', onData); };
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const sni = parseClientHelloSni(buf);
      if (sni === undefined) return; // ClientHello 还没收全
      cleanup();
      if (sni && !JUMP_HOST_RE.test(sni) && isPassthroughHost(sni)) {
        socket.pause();
        resolvePassthroughIP(sni, (err, ip) => {
          if (err) {
            console.log(`[PASS] ${sni} resolve failed: ${err.message}  (from ${socket.remoteAddress})`);
            socket.destroy();
            return;
          }
          const up = net.connect({ host: ip, port: 443 }, () => {
            console.log(`[PASS] ${sni} -> ${ip}:443  (from ${socket.remoteAddress})`);
            up.write(buf);
            socket.pipe(up);
            up.pipe(socket);
            socket.resume();
          });
          up.on('error', (e) => {
            console.log(`[PASS] ${sni} -> ${ip}:443 error: ${e.message}`);
            socket.destroy();
          });
          socket.on('error', () => up.destroy());
          socket.on('close', () => up.destroy());
          up.on('close', () => socket.destroy());
        });
      } else {
        // 非透传：先挂上 TLS 终止服务器，再把已读到的字节塞回去
        httpsProxy.emit('connection', socket);
        socket.unshift(buf);
      }
    };
    socket.on('data', onData);
    socket.on('error', () => clearTimeout(timer));
    socket.on('close', () => clearTimeout(timer));
  });
  tlsFront.on('error', (err) => {
    console.error(`[HTTPS] Front listen failed: ${err.message}`);
  });
  tlsFront.listen(CONFIG.httpsPort, '0.0.0.0', () => {
    console.log(`[HTTPS] Bound 0.0.0.0:${CONFIG.httpsPort}  (SNI passthrough: ${CONFIG.passthroughHosts.join(', ')})`);
  });

  // 80 端口：静态下载服务——downloads/ 目录下的文件按路径返回，
  // 带 Content-Disposition: attachment，让 WebView/下载器把文件存到设备
  //（下载入口放在阅读器页面里，走 http 明文、不碰证书）。
  // 注意：该服务监听 0.0.0.0:80 且对所有 Host 生效，所以任何设备访问本机
  // 80 端口的任意 HTTP 站点都会看到 downloads 列表（不是透明代理）。
  const DOWNLOAD_DIR = path.join(__dirname, 'downloads');
  let dlCache = { mtime: null, list: [] };
  function listDownloads() {
    try {
      const st = fs.statSync(DOWNLOAD_DIR);
      if (!dlCache || dlCache.mtime !== st.mtimeMs) {
        dlCache = { mtime: st.mtimeMs, list: fs.readdirSync(DOWNLOAD_DIR).filter(f => !f.startsWith('.')) };
      }
      return dlCache.list;
    } catch (e) { return []; }
  }

  const MIME = {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
    '.mp4': 'video/mp4', '.flv': 'video/x-flv', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
    '.pdf': 'application/pdf',
  };

  // ------------------------------------------------------------
  // 明文 HTTP 资源替换
  //
  // 班级资料 6.0.1.3 的 API 与下载链路都是严格 TLS，但它的**图片/视频仍走明文 http**
  // （实测 Host=bj.download.cycore.cn，路径 /zhkt/… /question/… ，UA 为 Dalvik/2.1.0
  //  和 okhttp/5.1.0）。这些请求落到本机 80 端口，属于唯一能改内容的地方：
  // 命中资源路径时不再回 404，而是回 downloads/ 里的替换文件（同扩展名）。
  // 替换文件优先取 downloads/_replace.<ext>，其次 downloads/ 里任意同扩展名文件。
  // 注意：只是"改显示内容"，不能改 App 逻辑、不能绕过签名/校验。
  // ------------------------------------------------------------
  const RES_HOSTS = ['bj.download.cycore.cn', 'download.cycore.cn'];
  const RES_PATH_PREFIXES = ['/zhkt', '/question'];
  const EXT_ALIAS = { '.jpeg': '.jpg', '.m3u8': '.mp4', '.ts': '.mp4' };
  // 扩展名族：没有精确同名替换文件时，用同族的 _replace.<ext> 顶上
  // （Android 的 BitmapFactory/ExoPlayer 都是按文件头嗅探类型，不看 URL 后缀）
  const EXT_FAMILY = {
    image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'],
    video: ['.mp4', '.flv', '.ts', '.m3u8'],
    audio: ['.mp3', '.m4a'],
  };
  function familyOf(ext) {
    for (const k of Object.keys(EXT_FAMILY)) if (EXT_FAMILY[k].includes(ext)) return EXT_FAMILY[k];
    return [ext];
  }

  function isPlainResRequest(host, pathname) {
    const h = String(host || '').split(':')[0].trim().toLowerCase();
    if (!RES_HOSTS.includes(h)) return false;
    const p = String(pathname || '').toLowerCase();
    if (RES_PATH_PREFIXES.some(pre => p.startsWith(pre))) return true;
    // 其他路径（如 /zx-container-client/…jpg）只要是媒体扩展名，也当资源处理
    const raw = path.extname(p);
    const ext = EXT_ALIAS[raw] || raw;
    return Object.values(EXT_FAMILY).some(list => list.includes(ext));
  }

  function pickReplacement(pathname) {
    const raw = path.extname(String(pathname || '')).toLowerCase();
    const ext = EXT_ALIAS[raw] || raw;
    if (!MIME[ext]) return null;
    const files = listDownloads();
    const preferred = files.find(f => f.toLowerCase() === '_replace' + ext);
    if (preferred) return preferred;
    const sameExt = files.find(f => path.extname(f).toLowerCase() === ext);
    if (sameExt) return sameExt;
    for (const alt of familyOf(ext)) {
      const hit = files.find(f => f.toLowerCase() === '_replace' + alt);
      if (hit) return hit;
    }
    for (const alt of familyOf(ext)) {
      const hit = files.find(f => path.extname(f).toLowerCase() === alt);
      if (hit) return hit;
    }
    return null;
  }

  // 实际发响应：命中资源路径 → 回 downloads/ 里的替换文件（支持 Range，播放器要用）
  // 返回 true 表示"这个请求我接了"，调用方不要再回 404 / 不要再指到阅读器。
  plainResHook = (host, rawUrl, req, res) => {
    let pathname;
    try {
      pathname = new URL(rawUrl, 'http://x').pathname;
    } catch (e) { return false; }
    if (!isPlainResRequest(host, pathname)) return false;
    const name = pickReplacement(pathname);
    if (!name) {
      const ext = path.extname(pathname).toLowerCase() || '?';
      console.log(`[RES] RES-miss ${pathname}  (no ${ext} replacement in downloads/)`);
      return false;
    }
    fs.readFile(path.join(DOWNLOAD_DIR, name), (err, data) => {
      if (err) {
        console.log(`[RES] RES-read-fail ${name}: ${err.message}`);
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('read error');
        return;
      }
      const type = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
      const range = String(req.headers.range || '');
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m && (m[1] || m[2])) {
        let start = m[1] === '' ? Math.max(0, data.length - parseInt(m[2], 10)) : parseInt(m[1], 10);
        let end = (m[1] === '' || m[2] === '') ? data.length - 1 : Math.min(parseInt(m[2], 10), data.length - 1);
        if (isNaN(start) || isNaN(end) || start > end || start >= data.length) {
          res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); res.end(); return;
        }
        const chunk = data.subarray(start, end + 1);
        console.log(`[RES] RES-hit  ${pathname} -> downloads/${name}  [range ${start}-${end}/${data.length}]`);
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Length': chunk.length,
          'Content-Range': `bytes ${start}-${end}/${data.length}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(chunk);
        return;
      }
      console.log(`[RES] RES-hit  ${pathname} -> downloads/${name}  (${data.length} B, ${type})`);
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': data.length,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(data);
    });
    return true;
  };

  // 生成一张占位 PNG（无第三方依赖）：深色底 + 白边框 + 金色对角线。
  // 用途是"肉眼可确认替换已生效"——平板本来要显示的图片会变成这张图。
  const CRC_TABLE = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c;
    }
    return t;
  })();
  function crc32(buf) {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }
  function pngChunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  }
  function makePlaceholderPng(w, h) {
    const stride = w * 3 + 1;
    const raw = Buffer.alloc(stride * h);
    for (let y = 0; y < h; y++) {
      const off = y * stride;
      raw[off] = 0; // filter: none
      for (let x = 0; x < w; x++) {
        const p = off + 1 + x * 3;
        const border = x < 8 || y < 8 || x >= w - 8 || y >= h - 8;
        const diag = Math.abs(x / (w - 1) - y / (h - 1)) < 0.015;
        const anti = Math.abs(x / (w - 1) + y / (h - 1) - 1) < 0.015;
        if (border) { raw[p] = 0xFF; raw[p + 1] = 0xFF; raw[p + 2] = 0xFF; }
        else if (diag || anti) { raw[p] = 0xFF; raw[p + 1] = 0xC4; raw[p + 2] = 0x2E; }
        else { raw[p] = 0x0F; raw[p + 1] = 0x2B; raw[p + 2] = 0x24; }
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8bit truecolor
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
  }
  // 首次启动时放一张默认替换图，让明文资源立刻有东西可回
  try {
    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    const defPng = path.join(DOWNLOAD_DIR, '_replace.png');
    if (!fs.existsSync(defPng)) {
      fs.writeFileSync(defPng, makePlaceholderPng(480, 360));
      console.log('[HTTP80] 已生成默认替换图 downloads/_replace.png');
    }
  } catch (e) {
    console.error(`[HTTP80] 生成默认替换图失败: ${e.message}`);
  }

  const httpDL = http.createServer((req, res) => {
    // 只处理回环与热点子网（192.168.137.0/24）来的请求，其他来源一律 403
    const remote = String(req.socket.remoteAddress || '');
    if (!/^(::1|127\.|::ffff:127\.|192\.168\.137\.|::ffff:192\.168\.137\.)/.test(remote)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('forbidden');
      return;
    }
    const u = new URL(req.url, 'http://x');
    console.log(`[HTTP80] ${req.method} host=${req.headers.host || '-'} ${req.url}  (from ${req.socket.remoteAddress})  ua=${req.headers['user-agent'] || '-'}`);
    // 明文资源路径（图片/视频）：回 downloads/ 里的替换文件
    if (plainResHook && plainResHook(req.headers.host, req.url, req, res)) return;
    // 列表：直接回一个可点的小页面（调试用）；?json=1 返回 JSON 供阅读器轮询
    if (u.pathname === '/' || u.pathname === '/_list') {
      const files = listDownloads();
      if (u.searchParams.get('json') === '1') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(files));
        return;
      }
      const body = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>downloads</title></head><body><h3>downloads (' + files.length + ')</h3><ul>' +
        files.map(f => `<li><a href="/d/${encodeURIComponent(f)}">${f}</a></li>`).join('') + '</ul></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    // 文件：/d/<名字> → 以附件形式返回
    if (u.pathname.startsWith('/d/')) {
      const name = decodeURIComponent(u.pathname.slice(3));
      // 禁目录穿越：只允许 downloads/ 下的直接文件名
      if (/[\\/]|\.\./.test(name) || name.startsWith('.')) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('bad name'); return;
      }
      const fp = path.join(DOWNLOAD_DIR, name);
      fs.readFile(fp, (err, data) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return;
        }
        // 按扩展名给 MIME，二进制（apk/zip）一律 octet-stream，避免被当 html 打开
        const ext = path.extname(name).toLowerCase();
        const type = MIME[ext] || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': data.length,
          'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
          'Cache-Control': 'no-store',
        });
        res.end(data);
      });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  });
  httpDL.on('error', (err) => {
    console.error(`[HTTP80] listen failed: ${err.message}`);
  });
  httpDL.listen(80, '0.0.0.0', () => {
    console.log('[HTTP80] Bound 0.0.0.0:80  (download server, files in ./downloads)');
  });

  console.log('');
  console.log('------------------------------------------------');
  console.log('  Service running. Press Ctrl+C to stop.');
  console.log('------------------------------------------------');
  console.log('');
  console.log('  Client steps:');
  console.log('  1. Connect to this PC hotspot');
  console.log('  2. ClassStudy resource domains (80 replacement / 443 SNI passthrough):');
  CONFIG.interceptDomains.forEach(domain => {
    console.log(`     - ${domain}`);
  });
  console.log(`  3. Reader: http://${CONFIG.hotspotIP}:${CONFIG.targetPort}`);
  console.log('');
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nShutting down...');
  process.exit(0);
});

// Global error handling — network errors should never crash the process
process.on('uncaughtException', (err) => {
  console.error(`[ERROR] Uncaught: ${err.message}`);
  console.error(err.stack);
  if (err.code === 'EACCES') {
    console.error('Insufficient privileges! Run as Administrator.');
    process.exit(1);
  }
  if (err.code === 'EADDRINUSE') {
    console.error('Port already in use! Close the conflicting program first.');
    console.error(`Run: netstat -ano | findstr :${err.port || 'PORT'}`);
    process.exit(1);
  }
  // All other errors (ECONNRESET, EPIPE, etc.) are non-fatal — keep running
  console.error('[ERROR] Non-fatal error, service continues running.');
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[ERROR] Unhandled rejection:', reason);
  // Non-fatal — keep running
});

main();
