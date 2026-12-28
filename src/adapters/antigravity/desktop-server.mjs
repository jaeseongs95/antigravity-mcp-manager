/**
 * Standalone Loopback Desktop Server for Antigravity Settings Menu Integration
 * (`src/adapters/antigravity/desktop-server.mjs`).
 *
 * Reuses 100% of the verified v2.0.0 core (`McpManagerService`), write-jailed FS store
 * (`createFsConfigStore`), loopback-only LS inspector (`createAntigravityLsInspector`),
 * and hardened HTTP security middleware (`attachSidecarSecurityMiddleware` + `registerSidecarRoutes`)
 * without requiring `sidecar_sdk`. Zero `child_process` imports.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpManagerService } from '../../core/manager-service.mjs';
import { createFsConfigStore } from '../fs-config-store.mjs';
import { assertSupportedNodeVersion } from '../node-version-guard.mjs';
import { ANTIGRAVITY_DIALECT } from './dialect.mjs';
import { resolveAntigravityPaths } from './paths.mjs';
import { createAntigravityLsInspector } from './ls-inspector.mjs';
import {
  attachSidecarSecurityMiddleware,
  registerSidecarRoutes,
  SECURITY_HEADERS,
} from '../sidecar/http-app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UI_DIR = path.resolve(__dirname, '../../ui');

class DesktopResponse {
  constructor(body, { contentType = 'application/json; charset=utf-8', status = 200, headers = {} } = {}) {
    this.body = body;
    this.contentType = contentType;
    this.status = status;
    this.headers = headers;
  }
}

const MINIMAL_PRELOAD_JS =
  'window.sidecar = window.sidecar || { getWorkspaceUris: async () => [] };\n';

function sendAsyncResponse(res, producer, fallbackError, { headOnly = false } = {}) {
  Promise.resolve()
    .then(producer)
    .then((out) => {
      if (res.headersSent) return;
      res.writeHead(out.status || 200, { 'Content-Type': out.contentType, ...out.headers });
      res.end(headOnly ? undefined : out.body);
    })
    .catch((err) => {
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[antigravity-mcp-manager] async HTTP handler error:', err?.code || err?.name || 'ERR_INTERNAL');
      }
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
        res.end(headOnly ? undefined : JSON.stringify({ ok: false, error: fallbackError }));
      }
    });
}

/**
 * Starts the standalone loopback HTTP reference server bound to `127.0.0.1` with session token authentication.
 * Fails fast with `ERR_UNSUPPORTED_NODE_VERSION` when invoked on Node.js `< 24.0.0`.
 *
 * @param {{ homeDir?: string, lsAddress?: string, csrfToken?: string, token?: string, port?: number, uiDir?: string, nodeVersion?: string }} [options]
 * @returns {Promise<{ server: import('node:http').Server, port: number, token: string, url: string, close: () => Promise<void> }>}
 */
export async function startDesktopMcpServer({
  homeDir = process.env.AGY_MCP_HOME_OVERRIDE || undefined,
  lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || '',
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  token = crypto.randomBytes(32).toString('hex'),
  port = 0,
  uiDir = DEFAULT_UI_DIR,
  nodeVersion = process.versions.node,
} = {}) {
  assertSupportedNodeVersion(nodeVersion);
  const paths = resolveAntigravityPaths({ homeDir });
  const configStore = createFsConfigStore({
    globalConfigPath: paths.globalConfigPath,
    pluginRoots: paths.pluginRoots,
    legacyConfigPath: paths.legacyConfigPath,
    backupDir: paths.backupDir,
  });
  const runtimeInspector = createAntigravityLsInspector({ lsAddress, csrfToken });
  const service = new McpManagerService({
    configStore,
    dialect: ANTIGRAVITY_DIALECT,
    runtimeInspector,
  });

  const pages = new Map();
  const apis = new Map();
  const app = {
    page(routePath, handler) {
      pages.set(routePath, handler);
    },
    api(routePath, handler, method = 'POST') {
      if (!apis.has(routePath)) apis.set(routePath, new Map());
      apis.get(routePath).set(method.toUpperCase(), handler);
    },
  };

  registerSidecarRoutes({ app, ResponseClass: DesktopResponse, service, uiDir });
  app.api(
    '/preload.js',
    () =>
      new DesktopResponse(MINIMAL_PRELOAD_JS, {
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        headers: { ...SECURITY_HEADERS },
      }),
    'GET'
  );

  const server = http.createServer((req, res) => {
    const parsedUrl = URL.parse(req.url || '/', 'http://127.0.0.1');
    if (!parsedUrl) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ ok: false, error: 'Bad Request' }));
      return;
    }
    const { pathname } = parsedUrl;

    if ((req.method === 'GET' || req.method === 'HEAD') && pages.has(pathname)) {
      sendAsyncResponse(res, () => pages.get(pathname)(), 'Failed to serve page', { headOnly: req.method === 'HEAD' });
      return;
    }

    if (apis.has(pathname)) {
      const methodMap = apis.get(pathname);
      const effectiveMethod = req.method === 'HEAD' && methodMap.has('GET') ? 'GET' : req.method;
      if (!methodMap.has(effectiveMethod)) {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
        return;
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        sendAsyncResponse(res, () => methodMap.get(effectiveMethod)({}), 'Failed to serve resource', {
          headOnly: req.method === 'HEAD',
        });
        return;
      }
      // Note: attachSidecarSecurityMiddleware enforces DEFAULT_MAX_BODY_BYTES (413)
      // before replaying bounded request streams to this handler.
      const chunks = [];
      req.on('data', (c) => {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
      });
      req.on('end', async () => {
        if (res.headersSent) return;
        let data = {};
        try {
          const rawBody = Buffer.concat(chunks).toString('utf8');
          data = rawBody ? JSON.parse(rawBody) : {};
        } catch (parseErr) {
          if (!res.headersSent) {
            const isSyntaxErr = parseErr instanceof SyntaxError;
            res.writeHead(isSyntaxErr ? 400 : 500, {
              'Content-Type': 'application/json; charset=utf-8',
              ...SECURITY_HEADERS,
            });
            res.end(
              JSON.stringify({
                ok: false,
                error: isSyntaxErr ? 'Invalid JSON request body' : 'Internal server error',
              })
            );
          }
          return;
        }
        try {
          const out = await methodMap.get(req.method)(data);
          if (!res.headersSent) {
            res.writeHead(out.status || 200, { 'Content-Type': out.contentType, ...out.headers });
            res.end(out.body);
          }
        } catch (err) {
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[antigravity-mcp-manager] API route handler error:', err?.code || err?.name || 'ERR_INTERNAL');
          }
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
            res.end(JSON.stringify({ ok: false, error: 'Internal server error' }));
          }
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
    res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
  });

  attachSidecarSecurityMiddleware(server, { token });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const boundPort = server.address().port;
  const url = `http://127.0.0.1:${boundPort}/#token=${encodeURIComponent(token)}`;

  return {
    server,
    port: boundPort,
    token,
    url,
    close: () =>
      new Promise((resolve) => {
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
