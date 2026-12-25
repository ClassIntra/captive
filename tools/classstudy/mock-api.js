#!/usr/bin/env node
/**
 * mock-api.js — ClassStudy 6.0.1.3 业务 API 的本地模拟服务端
 *
 * 用途：
 *   1. 校验 fsp shield 签名（S-Auth-Signature）与 AppId，确认请求构造与 App 一致；
 *   2. 对下载/预览/审核/评论分享权限/MD5 校验等接口返回可控数据；
 *   3. 配合阅读器/劫持或测试机 hosts 做端到端联调（平板无法信任本地 CA 时只能用于 PC/模拟器）。
 *
 * 注意：authType=1 的请求体由 App 的 RSA 公钥加密，服务端需要对应私钥才能解密；
 * 本脚本只校验签名并原样处理 query，不尝试解密请求体（getCacheUrl 本身无 body）。
 *
 * 用法：
 *   node tools/classstudy/mock-api.js [--port 18443] [--bind 127.0.0.1] [--tls] [--resource file]
 */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { signRequestHeaders, DEFAULT_CONFIG } = require('./fsp-sign');

const args = process.argv.slice(2);
function opt(name, def) {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  if (i + 1 < args.length && !args[i + 1].startsWith('--')) return args[i + 1];
  return true;
}
const PORT = Number(opt('port', process.env.MOCK_PORT || 18443));
const BIND = opt('bind', '127.0.0.1');
const USE_TLS = Boolean(opt('tls', false));
const RESOURCE_PATH = opt('resource', null);
const APP_ID = DEFAULT_CONFIG.appId;
const APP_SECRET = DEFAULT_CONFIG.appSecret;

const repoRoot = path.resolve(__dirname, '..', '..');
const certDir = path.join(repoRoot, 'certs');
const fallbackResource = Buffer.from('ClassStudy mock resource\n', 'utf8');
const DEFAULT_RES_ID = 'mock-res-0001';

function loadResource() {
  if (RESOURCE_PATH) return fs.readFileSync(RESOURCE_PATH);
  return fallbackResource;
}

let resourceBuf = loadResource();
let resourceMd5 = crypto.createHash('md5').update(resourceBuf).digest('hex');

function baseUrl() {
  return `${USE_TLS ? 'https' : 'http'}://${BIND === '0.0.0.0' ? '127.0.0.1' : BIND}:${PORT}`;
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'S-Auth-Mock': '1',
  });
  res.end(body);
}

function ok(data) {
  return { code: 200, message: 'SUCCESS', data };
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function verifySignature(req) {
  const h = (name) => req.headers[name.toLowerCase()];
  const appId = h('s-auth-appid');
  if (appId !== APP_ID) {
    return { ok: false, status: 403, body: { message: '[S-AUTH-APPID]校验失败!', statusCode: 'SHD-0101' } };
  }
  if (h('s-auth-version') !== '1' || !h('s-auth-nonce') || !h('s-auth-timestamp')) {
    return { ok: false, status: 403, body: { message: '[S-AUTH-HEADER]校验失败!', statusCode: 'SHD-0102' } };
  }
  const expected = signRequestHeaders({
    secret: APP_SECRET,
    pathWithQuery: req.url,
    randomKey: h('s-auth-randomkey') || '',
    nonce: h('s-auth-nonce'),
    timestamp: h('s-auth-timestamp'),
    appId,
    contentMd5: h('s-content-md5') || '',
  });
  const got = h('s-auth-signature') || '';
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(got, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      status: 403,
      body: { message: '[S-AUTH-SIGNATURE]校验失败!', statusCode: 'SHD-0104', expected },
    };
  }
  return { ok: true };
}

function parseQuery(pathname, searchParams) {
  const q = {};
  for (const [k, v] of searchParams.entries()) q[k] = v;
  return q;
}

async function handleApi(req, res, pathname, q, rawBody) {
  const fileUrl = `${baseUrl()}/files/resource`;

  // 审核结果：resultStatus=2 且 riskLevel=PASS -> 本地判定 status=0（通过）
  if (pathname === '/futureclass/resourceServer/share/resource/review/result') {
    return sendJson(
      res,
      200,
      ok({
        resId: q.resId || DEFAULT_RES_ID,
        resultStatus: 2,
        riskLevel: 'PASS',
        riskDescription: '',
        machineStatus: 1,
        personStatus: 1,
        url: '',
      })
    );
  }
  if (pathname === '/futureclass/resourceServer/share/resource/review/batch/result') {
    let resIds = [];
    if (rawBody && rawBody.length) {
      try {
        const form = new URLSearchParams(rawBody.toString('utf8'));
        const raw = form.get('resIds') || '';
        resIds = raw.split(',').filter(Boolean);
      } catch (_) {
        resIds = [];
      }
    }
    return sendJson(
      res,
      200,
      {
        code: 200,
        message: 'SUCCESS',
        traceId: 'mock-trace',
        data: resIds.map((id) => ({
          resId: id,
          resultStatus: 2,
          riskLevel: 'PASS',
          riskDescription: '',
          machineStatus: 1,
          personStatus: 1,
          url: '',
        })),
      }
    );
  }

  // 评论 / 分享许可：全部放开
  if (pathname === '/futureclass/resourceServer/token/ban/stu/permit/status') {
    return sendJson(
      res,
      200,
      ok({
        id: q.studentId || 'mock-student',
        loginName: 'mock',
        userName: 'mock',
        userPhoto: '',
        ifPermitComments: true,
        ifPermitShare: true,
      })
    );
  }

  // 下载 / 预览 URL
  if (pathname === '/futureclass/studentserver/stuRes/v2/school/getDownloadUrl') {
    return sendJson(res, 200, ok({ fileUrl }));
  }
  if (pathname === '/futureclass/studentserver/stuRes/v2/school/getPreviewUrl') {
    return sendJson(
      res,
      200,
      ok({ pdf: '', preview: fileUrl, previewForH5: fileUrl, previewForMobile: fileUrl, screenShot: [] })
    );
  }
  if (pathname === '/futureclass/cacheCenter/projectResource/getResourceFile') {
    const mk = (fileType) => ({
      id: `mock-file-${fileType}`,
      resourceId: q.resourceId || DEFAULT_RES_ID,
      projectCode: q.projectCode || 'mock-project',
      fileType,
      fileUrl,
      fileMd5: resourceMd5,
      fileLength: resourceBuf.length,
      extension: 'txt',
      filePath: '/mock/resource.txt',
      downloadHost: baseUrl(),
      contextId: '',
      syncStatus: 1,
      createTime: Date.now(),
      modifyTime: Date.now(),
    });
    return sendJson(
      res,
      200,
      ok({
        cityId: 'mock',
        countyId: 'mock',
        schoolId: 'mock',
        userId: q.userId || 'mock',
        projectCode: q.projectCode || 'mock-project',
        resourceId: q.resourceId || DEFAULT_RES_ID,
        source: 1,
        createTime: Date.now(),
        modifyTime: Date.now(),
        fileInfos: [mk(0), mk(2), mk(3)],
      })
    );
  }
  if (pathname === '/futureclass/cacheCenter/areaProject/getUserProjects') {
    return sendJson(
      res,
      200,
      ok({
        projectCode: 'mock-project',
        title: 'Mock Project',
        projectHost: baseUrl(),
        projectLevel: '1',
        schoolId: 'mock',
        cityId: 'mock',
        countyId: 'mock',
        createTime: '2026-01-01 00:00:00',
        modifyTime: '2026-01-01 00:00:00',
      })
    );
  }

  // authType=1 接口：返回明文空缓存（与线上实测一致，响应未加密）
  if (pathname === '/futureclass/cacheServer/getCacheUrl') {
    return sendJson(res, 200, { code: 200, message: 'SUCCESS', data: { cacheDownloadUrl: '', downloadUrl: '', cachePreviewUrl: '', previewUrl: '' } });
  }

  // 服务端 MD5 批量查询（注意此接口返回顶层 code/data，不包 BaseResponse）
  if (pathname === '/futureclass/studentserver/stuRes/school/md5') {
    const ids = String(q.resId || '').split(',').filter(Boolean);
    const list = (ids.length ? ids : [DEFAULT_RES_ID]).map((id) => ({ resId: id, md5: resourceMd5 }));
    return sendJson(res, 200, { code: 200, message: 'SUCCESS', data: list });
  }

  // 其余接口一律成功返回空数据
  return sendJson(res, 200, ok(null));
}

async function requestListener(req, res) {
  const raw = await readBody(req);
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = u.pathname;
  const q = parseQuery(pathname, u.searchParams);

  if (pathname === '/files/resource' || pathname.startsWith('/files/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    const range = req.headers.range;
    let start = 0;
    let end = resourceBuf.length - 1;
    let status = 200;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        if (m[1] !== '') start = Number(m[1]);
        if (m[2] !== '') end = Math.min(Number(m[2]), resourceBuf.length - 1);
        status = 206;
      }
    }
    const chunk = resourceBuf.subarray(start, end + 1);
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Length': chunk.length,
      'Content-Disposition': 'attachment; filename="mock-resource.txt"',
      'Accept-Ranges': 'bytes',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${resourceBuf.length}`;
    console.log(`[FILE] ${req.method} ${req.url} -> ${status} ${chunk.length}B`);
    res.writeHead(status, headers);
    return res.end(req.method === 'HEAD' ? undefined : chunk);
  }

  const v = verifySignature(req);
  const token = req.headers['s-auth-token'] ? 'token=yes' : 'token=no';
  const sigState = v.ok ? 'OK' : 'FAIL';
  console.log(
    `[API] ${req.method} ${pathname} ${sigState} ${token} authRandomKey=${req.headers['s-auth-randomkey'] ? 'yes' : 'no'} body=${raw.length}B`
  );
  if (!v.ok) return sendJson(res, v.status, v.body);
  if (raw.length && req.headers['s-auth-randomkey']) {
    console.log('[API] authType=1 请求体已由 App 公钥加密（mock 无私钥，仅校验签名与 query）');
  }
  try {
    await handleApi(req, res, pathname, q, raw);
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { code: 500, message: String(e && e.message ? e.message : e), data: null });
  }
}

function createServer() {
  if (!USE_TLS) return http.createServer(requestListener);
  const keyPath = path.join(certDir, 'key.pem');
  const certPath = path.join(certDir, 'cert.pem');
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    throw new Error(`TLS 模式需要 ${keyPath} 和 ${certPath}（见 README「生成 TLS 证书」）`);
  }
  return https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, requestListener);
}

if (require.main === module) {
  if (opt('help', false)) {
    console.log('用法: node mock-api.js [--port 18443] [--bind 127.0.0.1] [--tls] [--resource <file>]');
    process.exit(0);
  }
  createServer().listen(PORT, BIND, () => {
    console.log(`[MOCK] ${baseUrl()}  resource=${resourceBuf.length}B md5=${resourceMd5}`);
  });
}

module.exports = { requestListener, createServer };
