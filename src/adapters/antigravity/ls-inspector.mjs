/**
 * Read-Only Antigravity Language Server Inspector (`src/adapters/antigravity/ls-inspector.mjs`).
 *
 * Calls ONLY read-only Connect RPCs (`GetMcpServerStates`, `GetAllPlugins`) using
 * `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN`. Never invokes mutation RPCs
 * and never exposes CSRF tokens, env maps, or header secrets in returned DTOs.
 */

import { MCP_SERVER_STATUS } from '../../core/model.mjs';
import { redactErrorMessage } from '../../core/secret-redactor.mjs';
import { isLoopbackHostname } from '../../core/validator.mjs';

const LS_SERVICE_PREFIX = '/exa.language_server_pb.LanguageServerService';
const AUTH_ERROR_RE = /\b(?:unauthorized|unauthenticated|auth(?:entication|orization)?\s+required|oauth)\b/i;

function resolveSafeLoopbackOrigin(lsAddress) {
  if (typeof lsAddress !== 'string' || !lsAddress.trim()) return null;
  const parsed = URL.parse(`http://${lsAddress.trim()}`);
  if (!parsed || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return null;
  }
  return isLoopbackHostname(parsed.hostname) ? parsed.origin : null;
}

/**
 * Creates a read-only loopback Connect RPC runtime inspector for Antigravity Language Server states.
 *
 * @param {{ lsAddress?: string, csrfToken?: string, fetchImpl?: typeof globalThis.fetch, timeoutMs?: number }} [options]
 * @returns {import('../../core/ports.mjs').RuntimeInspectorPort}
 */
export function createAntigravityLsInspector({
  lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || '',
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 2500,
} = {}) {
  const effectiveTimeoutMs = Math.max(1, Number(timeoutMs) || 2500);

  async function postLsReadRpc(method, bodyObj = {}, externalSignal = null) {
    const loopbackOrigin = resolveSafeLoopbackOrigin(lsAddress);
    if (!loopbackOrigin || !csrfToken || typeof fetchImpl !== 'function') {
      return null;
    }
    if (externalSignal?.aborted) {
      return null;
    }
    const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
    let signal = timeoutSignal;
    let duckController = null;
    let onDuckAbort = null;
    if (externalSignal instanceof AbortSignal) {
      signal = AbortSignal.any([timeoutSignal, externalSignal]);
    } else if (externalSignal && typeof externalSignal.addEventListener === 'function') {
      duckController = new AbortController();
      onDuckAbort = () => duckController.abort();
      externalSignal.addEventListener('abort', onDuckAbort, { once: true });
      signal = AbortSignal.any([timeoutSignal, duckController.signal]);
    }
    try {
      const url = `${loopbackOrigin}${LS_SERVICE_PREFIX}/${method}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': csrfToken,
        },
        body: JSON.stringify(bodyObj),
        signal,
      });
      if (!res.ok) return null;
      try {
        return await res.json();
      } catch (parseErr) {
        if (parseErr instanceof SyntaxError) return null;
        throw parseErr;
      }
    } catch (err) {
      if (err instanceof TypeError || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return null;
      }
      const code = typeof err?.code === 'string' ? err.code : '';
      if (/^(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE)$/.test(code)) {
        return null;
      }
      throw err;
    } finally {
      if (onDuckAbort && externalSignal && typeof externalSignal.removeEventListener === 'function') {
        try {
          externalSignal.removeEventListener('abort', onDuckAbort);
        } catch (teardownErr) {
          if (!(teardownErr instanceof TypeError)) {
            console.warn(
              '[antigravity-mcp-manager] ls-inspector abort listener cleanup failed:',
              redactErrorMessage(teardownErr)
            );
          }
        }
      }
    }
  }

  async function inspectRuntime(workspaceUris = [], { signal = null } = {}) {
    if (!lsAddress || !csrfToken || signal?.aborted) {
      return { available: false, servers: {}, plugins: [] };
    }

    const [statesRes, pluginsRes] = await Promise.all([
      postLsReadRpc('GetMcpServerStates', {}, signal),
      postLsReadRpc(
        'GetAllPlugins',
        Array.isArray(workspaceUris) && workspaceUris.length > 0 ? { workspaceUris } : {},
        signal
      ),
    ]);

    if (!statesRes && !pluginsRes) {
      return { available: false, servers: {}, plugins: [] };
    }

    const servers = Object.create(null);
    for (const st of Array.isArray(statesRes?.states) ? statesRes.states : []) {
      const name = st?.spec?.serverName || st?.spec?.name || st?.serverId || st?.name || st?.serverInfo?.name;
      if (!name || typeof name !== 'string') continue;
      const tools = Array.isArray(st.tools) ? st.tools : [];
      const toolNames = tools
        .map((t) => (typeof t?.name === 'string' ? t.name : null))
        .filter(Boolean);
      const rawErr =
        typeof st.error === 'string' && st.error.trim()
          ? st.error
          : Array.isArray(st.toolErrors) && st.toolErrors.length > 0
            ? String(st.toolErrors[0]?.error || st.toolErrors[0] || '')
            : null;
      const hasAuthToken = Boolean(st.hasAuthToken);
      const hasAuthUrl = typeof st.authUrl === 'string' && Boolean(st.authUrl.trim());
      const needsAuth = hasAuthUrl || (!hasAuthToken && Boolean(rawErr && AUTH_ERROR_RE.test(rawErr)));

      servers[name] = {
        status: String(st.status || MCP_SERVER_STATUS.UNKNOWN),
        toolCount: tools.length,
        toolNames,
        error: rawErr ? redactErrorMessage(rawErr) : null,
        hasAuthToken,
        needsAuth,
      };
    }

    const plugins = [];
    for (const p of Array.isArray(pluginsRes?.plugins) ? pluginsRes.plugins : []) {
      const dir = String(p?.path || '').split(/[/\\]/).filter(Boolean).pop() || String(p?.name || '');
      const mcpNames = (Array.isArray(p?.mcpServers) ? p.mcpServers : [])
        .map((m) => (typeof m?.name === 'string' ? m.name : null))
        .filter(Boolean);
      const isGlobal = Boolean(p?.isGlobal);
      plugins.push({
        name: String(p?.name || dir),
        dir,
        path: typeof p?.path === 'string' ? p.path : '',
        disabled: Boolean(p?.disabled),
        isGlobal,
        scope: isGlobal ? 'global' : 'workspace',
        mcpServerNames: mcpNames,
      });
    }

    return {
      available: true,
      servers,
      plugins,
    };
  }

  return { inspectRuntime };
}
