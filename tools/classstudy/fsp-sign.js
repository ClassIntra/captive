#!/usr/bin/env node
/**
 * fsp-sign.js — 复现 com.iflytek.fsp.shield.android.sdk 的请求签名与加密
 *
 * 依据 dex2（com.iflytek.classstudy 6.0.1.3）反编译结果：
 *   - RequestUtil.buildSdkRequest / signRequest / cryptRequest / parseToOkRequest
 *   - SignUtil.sign（HMAC-SHA256 + Base64）
 *   - CryptoUtils（RSA/ECB/PKCS1Padding + AES/CBC/PKCS5Padding，IV 全 0）
 *   - Native2AsciiUtils（header 非 ASCII 转 \uXXXX）
 *
 * 仅用于本地协议复现 / 服务端 mock 联调。用法：
 *   node fsp-sign.js get /futureclass/resourceServer/token/ban/stu/permit/status \
 *        --group abc3147bc59f4399945ab95bc4c7dc46 --query studentId=demo --send
 *   node fsp-sign.js post /futureclass/cacheServer/getCacheUrl \
 *        --group 3214192af32046edadf514fe5514b915 \
 *        --query userId=demo --query downloadUrl=https://example.com/a.pdf \
 *        --query previewUrl=https://example.com/a.pdf --auth 1
 */

'use strict';

const crypto = require('crypto');

const DEFAULT_CONFIG = {
  scheme: 'https',
  host: 'xktptapi.changyan.com',
  port: 443,
  appId: 'YFil5acT',
  appSecret: '9mzUQjwEUeuUs6mVz6aegJRZHiFEDASs',
  // strings.xml -> publickey（X.509 SubjectPublicKeyInfo，HEX）
  publicKeyHex:
    '305C300D06092A864886F70D0101010500034B0030480241008C7DD2EC94FDD809616F9A6CF6690C1C1A02AA1FFC5FD2AA71B2945F65A2C442EDE3B62F997C1B2EBE2ECDF57B52EC369A5934D4951EDC70FEA11E977DABA3810203010001',
  stage: 'RELEASE',
  sdkVersion: '1.0.7', // BuildConfig.VERSION_NAME
  sdkAgent: 'ShieldAndroidSDK',
};

/** Java URLEncoder.encode(str, "UTF-8")，随后把 '+' 换成 "%20" */
function javaUrlEncode(value) {
  const bytes = Buffer.from(String(value), 'utf8');
  let out = '';
  for (const b of bytes) {
    const c = String.fromCharCode(b);
    if (/[A-Za-z0-9.\-*_]/.test(c)) {
      out += c;
    } else if (c === ' ') {
      out += '+';
    } else {
      out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out.replace(/\+/g, '%20');
}

function buildParamString(params) {
  if (!params) return '';
  const entries = Array.isArray(params) ? params : Object.entries(params);
  if (!entries.length) return '';
  return entries.map(([k, v]) => `${k}=${javaUrlEncode(v)}`).join('&');
}

/** Native2AsciiUtils.native2Ascii：仅 > 0xFF 的字符转成 \uXXXX */
function native2Ascii(str) {
  let out = '';
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if (code <= 0xff) {
      out += ch;
    } else if (code <= 0xffff) {
      out += '\\u' + code.toString(16).padStart(4, '0');
    } else {
      // Java 的 char 以 UTF-16 代理对逐个处理
      for (let i = 0; i < ch.length; i++) {
        out += '\\u' + ch.charCodeAt(i).toString(16).padStart(4, '0');
      }
    }
  }
  return out;
}

function md5Base64(buf) {
  return crypto.createHash('md5').update(buf).digest('base64');
}

function hmacSha256Base64(secret, text) {
  return crypto.createHmac('sha256', Buffer.from(secret, 'utf8')).update(text, 'utf8').digest('base64');
}

/** SignUtil.sign：非空项按顺序用 '|' 拼接后 HMAC-SHA256 */
function buildStringToSign(parts) {
  return parts.filter((p) => p !== undefined && p !== null && p !== '').join('|');
}

function signRequestHeaders({ secret, pathWithQuery, randomKey, nonce, timestamp, appId, contentMd5 }) {
  const str = buildStringToSign([pathWithQuery, randomKey || '', nonce, timestamp, appId, contentMd5 || '']);
  return hmacSha256Base64(secret, str);
}

function getAesKey(randomKey) {
  const hex = crypto.createHash('md5').update(randomKey, 'utf8').digest('hex').toUpperCase();
  return hex.substring(8, 24).toLowerCase();
}

function aesEncode(randomKey, data) {
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(getAesKey(randomKey), 'utf8'), Buffer.alloc(16));
  return Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]).toString('base64');
}

function aesDecode(randomKey, base64Body) {
  const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(getAesKey(randomKey), 'utf8'), Buffer.alloc(16));
  return Buffer.concat([decipher.update(Buffer.from(base64Body, 'base64')), decipher.final()]);
}

function publicKeyObject(publicKeyHex) {
  const der = Buffer.from(publicKeyHex, 'hex');
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

function rsaEncode(publicKeyHex, text) {
  return crypto
    .publicEncrypt(
      { key: publicKeyObject(publicKeyHex), padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(text, 'utf8')
    )
    .toString('base64');
}

/**
 * CryptoUtils.rsaPubDecode：用 RSA 公钥做「解密」运算（服务端用私钥签/加密响应头时用）。
 * Node 的 publicDecrypt 对应 Java Cipher.init(DECRYPT_MODE, publicKey)。
 */
function rsaPubDecode(publicKeyHex, base64Text) {
  return crypto
    .publicDecrypt(
      { key: publicKeyObject(publicKeyHex), padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(base64Text, 'base64')
    )
    .toString('utf8');
}

/**
 * 组装与 App 等价的请求（不发送）。
 * @param {object} opts
 * @param {'GET'|'POST'} opts.method
 * @param {string} opts.path
 * @param {string} opts.groupId ApiRequest 构造函数第 5 个参数
 * @param {number} [opts.authType=0] 0 普通签名，1 额外 RSA+AES 加密
 * @param {Array<[string,string]>|object} [opts.query]
 * @param {Array<[string,string]>|object} [opts.form]
 * @param {Buffer|string} [opts.body]
 * @param {object} [opts.headers] 业务头（S-Auth-DeviceId/Token/ClientType 等）
 * @param {object} [opts.config]
 */
function buildSignedRequest(opts) {
  const cfg = { ...DEFAULT_CONFIG, ...(opts.config || {}) };
  const authType = opts.authType || 0;
  const query = opts.query || [];
  const queryString = buildParamString(query);
  const headers = {};

  // ApiHelperImpl.handleRequest 先补充业务头
  headers['S-Auth-ClientType'] = 'android';
  const extra = opts.headers || {};
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null) headers[k] = String(v);
  }

  let body = opts.body !== undefined && opts.body !== null ? Buffer.from(opts.body) : null;
  const hasForm = Array.isArray(opts.form) ? opts.form.length > 0 : !!(opts.form && Object.keys(opts.form).length);
  // getContentType：有 Content-Type 用指定值；有 body 用 octet-stream；有 form 用 urlencoded；否则 JSON
  let contentType = headers['Content-Type'] || null;

  // RequestUtil.cryptRequest（authType == 1）
  let randomKeyPlain = null;
  if (authType === 1) {
    randomKeyPlain = String(Math.floor((Math.random() * 9 + 1) * 100000)); // 100000..999999
    headers['S-Auth-RandomKey'] = rsaEncode(cfg.publicKeyHex, randomKeyPlain);
    const formString = buildParamString(opts.form);
    if (formString) {
      body = Buffer.from(aesEncode(randomKeyPlain, Buffer.from(formString, 'utf8')), 'utf8');
      opts.form = null; // cryptRequest 会清空 formParams，body 变成加密串
    } else if (body && body.length) {
      body = Buffer.from(aesEncode(randomKeyPlain, body), 'utf8');
    }
  } else if (hasForm) {
    body = Buffer.from(buildParamString(opts.form), 'utf8');
  }
  if (!contentType) {
    if (body !== null) contentType = 'application/octet-stream; charset=UTF-8';
    else if (opts.form && (Array.isArray(opts.form) ? opts.form.length : Object.keys(opts.form).length)) {
      contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
    } else contentType = 'application/json; charset=UTF-8';
  }

  // RequestUtil.buildSdkRequest
  const nonce = crypto.randomUUID();
  const timestamp = String(Date.now());
  headers['S-Auth-Nonce'] = nonce;
  headers['S-Auth-Version'] = '1';
  headers['S-Auth-Timestamp'] = timestamp;
  headers['S-Auth-GroupId'] = opts.groupId;
  headers['User-Agent'] = cfg.sdkAgent;
  headers['S-SDK-Version'] = cfg.sdkVersion;
  // buildSdkRequest：cryptRequest 之后 formParams 已被清空，因此 authType=1 加密后的 body 也会带 S-Content-MD5
  const formAfterCrypt = opts.form && (Array.isArray(opts.form) ? opts.form.length : Object.keys(opts.form).length);
  if (body && body.length && !formAfterCrypt) {
    headers['S-Content-MD5'] = md5Base64(body);
  }
  headers['S-Auth-Stage'] = cfg.stage;
  headers['S-Auth-AppId'] = cfg.appId;

  const pathWithQuery = queryString ? `${opts.path}?${queryString}` : opts.path;
  headers['S-Auth-Signature'] = signRequestHeaders({
    secret: cfg.appSecret,
    pathWithQuery,
    randomKey: headers['S-Auth-RandomKey'],
    nonce,
    timestamp,
    appId: cfg.appId,
    contentMd5: headers['S-Content-MD5'],
  });

  // RequestUtil.parseToOkRequest：header 非 ASCII 转义
  const encodedHeaders = {};
  for (const [k, v] of Object.entries(headers)) encodedHeaders[k] = native2Ascii(v);

  const url = `${cfg.scheme}://${cfg.host}:${cfg.port}${pathWithQuery}`;
  return {
    url,
    method: opts.method || 'GET',
    headers: encodedHeaders,
    body,
    contentType,
    pathWithQuery,
    randomKeyPlain,
  };
}

/**
 * 解析响应。authType=1 且响应头带 S-Auth-RandomKey 时按 CryptoUtils 解密
 * （注意：6.0.1.3 的 ApiHelperImpl.execute 只在非 HTTPS 分支调用 handleResponse，
 *  故这里提供解密切换，服务端若返回明文可直接用 rawBody）。
 */
function decodeResponse(respHeaders, rawBody, cfg) {
  const publicKeyHex = (cfg || DEFAULT_CONFIG).publicKeyHex;
  const randomKeyHeader = respHeaders['s-auth-randomkey'];
  if (!randomKeyHeader) return Buffer.from(rawBody);
  const randomKey = rsaPubDecode(publicKeyHex, randomKeyHeader);
  return aesDecode(randomKey, Buffer.from(rawBody).toString('utf8').trim());
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const args = { query: [], form: [], headers: {}, send: false, json: false, config: {} };
  args.method = (argv[0] || 'GET').toUpperCase();
  args.path = argv[1];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--group') args.groupId = next();
    else if (a === '--auth') args.authType = Number(next());
    else if (a === '--query') {
      const [k, ...v] = next().split('=');
      args.query.push([k, v.join('=')]);
    } else if (a === '--form') {
      const [k, ...v] = next().split('=');
      args.form.push([k, v.join('=')]);
    } else if (a === '--header') {
      const idx = next().indexOf('=');
      const s = argv[i];
      args.headers[s.slice(0, idx)] = s.slice(idx + 1);
    } else if (a === '--body') args.body = next();
    else if (a === '--token') args.headers['S-Auth-Token'] = next();
    else if (a === '--device') args.headers['S-Auth-DeviceId'] = next();
    else if (a === '--host') args.config.host = next();
    else if (a === '--port') args.config.port = Number(next());
    else if (a === '--scheme') args.config.scheme = next();
    else if (a === '--send') args.send = true;
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

async function cli() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.path) {
    console.log('用法: node fsp-sign.js <GET|POST> <path> --group <groupId> [--auth 1] [--query k=v]... [--body s] [--token t] [--device d] [--header k=v] [--host h] [--port p] [--scheme http|https] [--send]');
    return;
  }
  if (!args.groupId) throw new Error('缺少 --group（ApiRequest 第 5 个参数，如 51a521bd781245e49f2d9eacd42c29e8）');
  const req = buildSignedRequest(args);
  if (!args.send) {
    const printableHeaders = { ...req.headers, 'Content-Type': req.contentType };
    const out = {
      method: req.method,
      url: req.url,
      headers: printableHeaders,
      body: req.body ? req.body.toString('utf8') : null,
    };
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  const resp = await fetch(req.url, {
    method: req.method,
    headers: { ...req.headers, 'Content-Type': req.contentType, Accept: 'application/json' },
    body: req.body && req.body.length ? req.body : undefined,
  });
  const text = await resp.text();
  console.log(`HTTP ${resp.status}`);
  console.log(text);
  if (args.authType === 1) {
    const lower = {};
    resp.headers.forEach((v, k) => (lower[k.toLowerCase()] = v));
    if (lower['s-auth-randomkey']) {
      try {
        const plain = decodeResponse(lower, text);
        console.log('--- 解密后 ---');
        console.log(plain.toString('utf8'));
      } catch (e) {
        console.log('解密失败: ' + e.message);
      }
    }
  }
}

module.exports = {
  DEFAULT_CONFIG,
  javaUrlEncode,
  buildParamString,
  native2Ascii,
  md5Base64,
  hmacSha256Base64,
  buildStringToSign,
  signRequestHeaders,
  getAesKey,
  aesEncode,
  aesDecode,
  rsaEncode,
  rsaPubDecode,
  buildSignedRequest,
  decodeResponse,
};

if (require.main === module) {
  cli().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
