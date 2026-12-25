import net from 'net';
import { fetch as undiciFetch, type Agent } from 'undici';
import { isPrivateOrReservedIp, isSafeExternalHttpUrl } from '../utils/videoExtractor.ts';
import type {
  ConnectionDiagnosticResult,
  ConnectivitySettings,
  DiagnosticFailureReason,
  DnsProviderId,
  FallbackConnectionResult,
  FallbackStepTrace,
} from './connectivityTypes.ts';
import {
  classifyNetworkError,
  createSafePinnedDispatcher,
  fetchWebsiteViaBackend,
  isPermittedTargetUrl,
  verifyTlsCertificate,
  type SafeBackendFetchOptions,
} from './connectivityFetcher.ts';
import {
  appendConnectivityLog,
  clearHostCooldown,
  getHostCooldown,
  recordHostFailureForCooldown,
} from './connectivityStore.ts';
import {
  normalizeHostname,
  querySystemDns,
  resolveHostWithPolicy,
  TRUSTED_DNS_PROVIDERS,
  type DnsQueryDeps,
} from './dnsManager.ts';

export interface ConnectivityEngineDeps {
  dnsDeps?: DnsQueryDeps;
  allowLoopbackForTest?: boolean;
  /** Optional hook to simulate backend outage or Android WebView compatibility failure in tests */
  simulateBackendDown?: boolean;
  simulateWebViewError?: {
    reason: 'webview_incompat' | 'ssl_error' | 'http_error';
    message: string;
  };
}

async function probeServerDirect(
  urlStr: string,
  pinnedIps: string[] | undefined,
  timeoutMs: number,
  allowLoopbackForTest?: boolean
): Promise<{
  reachable: boolean;
  httpStatus?: number;
  reason: DiagnosticFailureReason;
  message: string;
}> {
  const dispatcher = createSafePinnedDispatcher({
    pinnedIps,
    allowLoopbackForTest,
    timeoutMs,
  });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res = await undiciFetch(urlStr, {
      method: 'HEAD',
      redirect: 'manual',
      signal: ctrl.signal,
      dispatcher,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    });
    if (res.status === 405 || res.status === 501) {
      await res.body?.cancel().catch(() => {});
      res = await undiciFetch(urlStr, {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        dispatcher,
        headers: {
          Range: 'bytes=0-0',
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        },
      });
    }
    await res.body?.cancel().catch(() => {});
    const isAvailable = res.status >= 200 && res.status < 500;
    const isServerDown = res.status >= 500;
    return {
      reachable: true,
      httpStatus: res.status,
      reason: isAvailable
        ? 'ok'
        : isServerDown
          ? 'server_unavailable'
          : 'http_error',
      message: isAvailable
        ? `Server responded with HTTP ${res.status}.`
        : `Website server returned HTTP ${res.status}.`,
    };
  } catch (err) {
    const classified = classifyNetworkError(err, urlStr);
    return {
      reachable: false,
      reason: classified.reason,
      message: classified.userMessage,
    };
  } finally {
    clearTimeout(timer);
    await (dispatcher as Agent).close().catch(() => {});
  }
}

/**
 * Performs comprehensive connectivity diagnostics for any website URL:
 * URL safety -> DNS/ISP block detection -> TLS certificate check -> HTTP server probe.
 */
export async function diagnoseWebsiteConnection(
  rawUrl: string,
  settings: ConnectivitySettings,
  deps: ConnectivityEngineDeps = {}
): Promise<ConnectionDiagnosticResult> {
  const startedAt = Date.now();
  const trimmed = rawUrl.trim();

  if (!isPermittedTargetUrl(trimmed, deps.allowLoopbackForTest)) {
    return {
      ok: false,
      url: trimmed,
      hostname: '',
      reason: 'ssrf_blocked',
      userMessage: 'Invalid or blocked URL. Only public http:// and https:// addresses are allowed.',
      technicalSummary: 'URL validation rejected scheme, syntax, or restricted host.',
      responseTimeMs: Date.now() - startedAt,
      dns: {
        status: 'failed',
        ips: [],
        providerUsed: settings.preferredDnsProvider,
        protocolUsed: settings.dnsProtocol,
        usedFallback: false,
        ispDnsBlocked: false,
        latencyMs: 0,
        message: 'URL failed pre-flight validation.',
      },
      ssl: {
        status: 'unknown',
        verified: false,
        message: 'Not checked.',
      },
      server: {
        status: 'failed',
        reachable: false,
        message: 'Not checked.',
      },
      checkedAt: Date.now(),
    };
  }

  const parsed = new URL(trimmed);
  const hostname = normalizeHostname(parsed.hostname);
  const isHttps = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;

  if (!deps.allowLoopbackForTest && net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    return {
      ok: false,
      url: trimmed,
      hostname,
      reason: 'ssrf_blocked',
      userMessage: 'Access blocked because the target resolves to a private, loopback, or metadata IP.',
      technicalSummary: 'IP literal failed SSRF policy.',
      responseTimeMs: Date.now() - startedAt,
      dns: {
        status: 'failed',
        ips: [],
        providerUsed: settings.preferredDnsProvider,
        protocolUsed: settings.dnsProtocol,
        usedFallback: false,
        ispDnsBlocked: false,
        latencyMs: 0,
        message: 'Private or reserved IP address blocked.',
      },
      ssl: { status: 'unknown', verified: false, message: 'Not checked.' },
      server: { status: 'failed', reachable: false, message: 'Blocked.' },
      checkedAt: Date.now(),
    };
  }

  let dnsResult =
    deps.allowLoopbackForTest && net.isIP(hostname)
      ? {
          ok: true,
          hostname,
          ips: [hostname],
          providerUsed: 'system' as DnsProviderId,
          protocolUsed: 'system' as const,
          usedFallback: false,
          ispDnsBlocked: false,
          latencyMs: 0,
          reason: 'ok' as const,
          message: 'Direct test host validated.',
        }
      : await resolveHostWithPolicy(hostname, settings, deps.dnsDeps);

  if (!dnsResult.ok) {
    appendConnectivityLog({
      level: 'warn',
      category: 'diagnostic',
      target: trimmed,
      reason: dnsResult.reason,
      message: dnsResult.message,
      durationMs: Date.now() - startedAt,
    });
    return {
      ok: false,
      url: trimmed,
      hostname,
      reason: dnsResult.reason,
      userMessage: dnsResult.message,
      technicalSummary: `DNS failure (${dnsResult.reason}) via ${dnsResult.providerUsed}.`,
      responseTimeMs: Date.now() - startedAt,
      dns: {
        status: 'failed',
        ips: [],
        providerUsed: dnsResult.providerUsed,
        protocolUsed: dnsResult.protocolUsed,
        usedFallback: dnsResult.usedFallback,
        ispDnsBlocked: dnsResult.ispDnsBlocked,
        latencyMs: dnsResult.latencyMs,
        message: dnsResult.message,
      },
      ssl: {
        status: 'unknown',
        verified: false,
        message: 'Skipped because DNS did not resolve.',
      },
      server: {
        status: 'failed',
        reachable: false,
        message: 'Host unreachable without DNS resolution.',
      },
      checkedAt: Date.now(),
    };
  }

  const targetIp = dnsResult.ips[0];
  let sslInfo = {
    status: (isHttps ? 'unknown' : 'ok') as ConnectionDiagnosticResult['ssl']['status'],
    verified: !isHttps,
    protocol: undefined as string | undefined,
    subjectCN: undefined as string | undefined,
    validTo: undefined as string | undefined,
    message: isHttps ? 'Pending TLS check.' : 'Plain HTTP (no TLS certificate).',
  };

  if (isHttps) {
    const tlsRes = await verifyTlsCertificate(
      hostname,
      port,
      targetIp,
      Math.min(settings.connectionTimeoutMs, 6000)
    );
    if (!tlsRes.verified) {
      const errClassification = classifyNetworkError(new Error(tlsRes.error || 'SSL error'), trimmed);
      const isSslSpecific = errClassification.reason === 'ssl_error' || !tlsRes.error?.includes('timed out');
      sslInfo = {
        status: 'failed',
        verified: false,
        protocol: tlsRes.protocol,
        subjectCN: tlsRes.subjectCN,
        validTo: tlsRes.validTo,
        message: tlsRes.error || 'SSL certificate verification failed.',
      };

      if (isSslSpecific && !tlsRes.error?.includes('ECONNREFUSED')) {
        const finalReason: DiagnosticFailureReason =
          errClassification.reason === 'connection_refused'
            ? 'connection_refused'
            : errClassification.reason === 'timeout'
              ? 'timeout'
              : 'ssl_error';
        const userMessage =
          finalReason === 'ssl_error'
            ? 'SSL/TLS certificate validation failed. Connection blocked for security.'
            : errClassification.userMessage;

        appendConnectivityLog({
          level: 'error',
          category: 'diagnostic',
          target: trimmed,
          reason: finalReason,
          message: userMessage,
          durationMs: Date.now() - startedAt,
        });

        return {
          ok: false,
          url: trimmed,
          hostname,
          reason: finalReason,
          userMessage,
          technicalSummary: `TLS check failed: ${sslInfo.message}`,
          responseTimeMs: Date.now() - startedAt,
          dns: {
            status: dnsResult.ispDnsBlocked ? 'degraded' : 'ok',
            ips: dnsResult.ips,
            providerUsed: dnsResult.providerUsed,
            protocolUsed: dnsResult.protocolUsed,
            usedFallback: dnsResult.usedFallback,
            ispDnsBlocked: dnsResult.ispDnsBlocked,
            latencyMs: dnsResult.latencyMs,
            message: dnsResult.message,
          },
          ssl: sslInfo,
          server: {
            status: 'failed',
            reachable: finalReason === 'ssl_error',
            message: sslInfo.message,
          },
          checkedAt: Date.now(),
        };
      }
    } else {
      sslInfo = {
        status: 'ok',
        verified: true,
        protocol: tlsRes.protocol,
        subjectCN: tlsRes.subjectCN,
        validTo: tlsRes.validTo,
        message: `Verified ${tlsRes.protocol || 'TLS'} certificate${tlsRes.subjectCN ? ` (${tlsRes.subjectCN})` : ''}.`,
      };
    }
  }

  const serverRes = await probeServerDirect(
    trimmed,
    dnsResult.ips,
    settings.connectionTimeoutMs,
    deps.allowLoopbackForTest
  );

  const finalReason: DiagnosticFailureReason = serverRes.reason;
  const ok = serverRes.reason === 'ok';
  const userMessage = ok
    ? dnsResult.ispDnsBlocked
      ? `Connected via alternative DNS (${TRUSTED_DNS_PROVIDERS[dnsResult.providerUsed].label}) after ISP DNS block.`
      : `Website reachable (HTTP ${serverRes.httpStatus}).`
    : serverRes.message;

  appendConnectivityLog({
    level: ok ? 'info' : 'warn',
    category: 'diagnostic',
    target: trimmed,
    reason: dnsResult.ispDnsBlocked && ok ? 'isp_dns_failure' : finalReason,
    message: userMessage,
    durationMs: Date.now() - startedAt,
  });

  return {
    ok,
    url: trimmed,
    hostname,
    reason: dnsResult.ispDnsBlocked && ok ? 'isp_dns_failure' : finalReason,
    userMessage,
    technicalSummary: `DNS=${dnsResult.providerUsed}(${dnsResult.protocolUsed}), SSL=${sslInfo.status}, HTTP=${serverRes.httpStatus ?? 'none'}`,
    httpStatus: serverRes.httpStatus,
    responseTimeMs: Date.now() - startedAt,
    dns: {
      status: dnsResult.ispDnsBlocked ? 'degraded' : 'ok',
      ips: dnsResult.ips,
      providerUsed: dnsResult.providerUsed,
      protocolUsed: dnsResult.protocolUsed,
      usedFallback: dnsResult.usedFallback,
      ispDnsBlocked: dnsResult.ispDnsBlocked,
      latencyMs: dnsResult.latencyMs,
      message: dnsResult.message,
    },
    ssl: sslInfo,
    server: {
      status: ok ? 'ok' : serverRes.reachable ? 'degraded' : 'failed',
      reachable: serverRes.reachable,
      httpStatus: serverRes.httpStatus,
      message: serverRes.message,
    },
    checkedAt: Date.now(),
  };
}

/**
 * 7-Step Fallback Connection Engine:
 * 1. Try normal connection (with cooldown guard against unavailable hosts)
 * 2. Diagnose DNS resolution (detect System DNS errors / ISP DNS sinkholing)
 * 3. Retry using approved alternative DNS resolver (DoH/DoT)
 * 4. Check website server availability (TLS/HTTP reachability)
 * 5. Use authorized backend fetching if supported & enabled
 * 6. Try configured fallback website/source
 * 7. Display meaningful diagnostic failure message if all steps fail
 */
export async function executeFallbackConnection(
  rawUrl: string,
  settings: ConnectivitySettings,
  deps: ConnectivityEngineDeps = {}
): Promise<FallbackConnectionResult> {
  const steps: FallbackStepTrace[] = [];
  const trimmed = rawUrl.trim();

  if (!settings.masterEnabled) {
    return {
      ok: false,
      requestedUrl: trimmed,
      resolvedUrl: trimmed,
      usedFallbackWebsite: false,
      usedBackendFetch: false,
      usedAlternativeDns: false,
      recommendExternalBrowser: false,
      cooldownActive: false,
      reason: 'disabled',
      userMessage: 'Connectivity Management System is turned OFF in Admin Settings.',
      steps,
    };
  }

  if (!isPermittedTargetUrl(trimmed, deps.allowLoopbackForTest)) {
    steps.push({
      step: 1,
      name: 'Normal Connection',
      status: 'failed',
      reason: 'ssrf_blocked',
      durationMs: 0,
      detail: 'URL failed public HTTP(S) validation.',
    });
    return {
      ok: false,
      requestedUrl: trimmed,
      resolvedUrl: trimmed,
      usedFallbackWebsite: false,
      usedBackendFetch: false,
      usedAlternativeDns: false,
      recommendExternalBrowser: false,
      cooldownActive: false,
      reason: 'ssrf_blocked',
      userMessage: 'Target URL is invalid or blocked for security.',
      steps,
    };
  }

  const parsed = new URL(trimmed);
  const hostname = normalizeHostname(parsed.hostname);

  if (!deps.allowLoopbackForTest && net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    steps.push({
      step: 1,
      name: 'Normal Connection',
      status: 'failed',
      reason: 'ssrf_blocked',
      durationMs: 0,
      detail: 'Private or loopback IP blocked by SSRF guard.',
    });
    return {
      ok: false,
      requestedUrl: trimmed,
      resolvedUrl: trimmed,
      usedFallbackWebsite: false,
      usedBackendFetch: false,
      usedAlternativeDns: false,
      recommendExternalBrowser: false,
      cooldownActive: false,
      reason: 'ssrf_blocked',
      userMessage: 'Blocked private, loopback, or metadata IP target.',
      steps,
    };
  }

  // Respect cooldown so unavailable servers are not repeatedly hammered
  const cooldown = getHostCooldown(hostname);
  if (cooldown.active) {
    steps.push({
      step: 1,
      name: 'Normal Connection',
      status: 'skipped',
      reason: cooldown.lastReason ?? 'server_unavailable',
      durationMs: 0,
      detail: `Skipped repeated retries during ${Math.ceil(cooldown.remainingMs / 1000)}s cooldown (${cooldown.failures} prior failures).`,
    });
  } else {
    // STEP 1: Normal connection via System DNS (or pinned loopback for tests)
    const s1Start = Date.now();
    const sysDns =
      deps.allowLoopbackForTest && net.isIP(hostname)
        ? { ok: true, ips: [hostname], allReturnedPrivate: false }
        : await querySystemDns(hostname, settings.dnsTimeoutMs, deps.dnsDeps?.systemLookup);

    if (sysDns.ok && sysDns.ips.length > 0 && !deps.simulateWebViewError) {
      const directRes = await probeServerDirect(
        trimmed,
        sysDns.ips,
        settings.connectionTimeoutMs,
        deps.allowLoopbackForTest
      );
      if (directRes.reason === 'ok') {
        clearHostCooldown(hostname);
        steps.push({
          step: 1,
          name: 'Normal Connection',
          status: 'passed',
          reason: 'ok',
          durationMs: Date.now() - s1Start,
          detail: `Connected normally (HTTP ${directRes.httpStatus}).`,
        });
        appendConnectivityLog({
          level: 'info',
          category: 'fallback',
          target: trimmed,
          reason: 'ok',
          message: `Connected normally at Step 1 (HTTP ${directRes.httpStatus}).`,
          durationMs: Date.now() - s1Start,
        });
        return {
          ok: true,
          requestedUrl: trimmed,
          resolvedUrl: trimmed,
          usedFallbackWebsite: false,
          usedBackendFetch: false,
          usedAlternativeDns: false,
          recommendExternalBrowser: false,
          cooldownActive: false,
          reason: 'ok',
          userMessage: `Website is working normally (HTTP ${directRes.httpStatus}).`,
          steps,
        };
      }

      steps.push({
        step: 1,
        name: 'Normal Connection',
        status: 'failed',
        reason: directRes.reason,
        durationMs: Date.now() - s1Start,
        detail: directRes.message,
      });

      // Security rule: NEVER try to bypass an explicit SSL/TLS certificate error
      if (directRes.reason === 'ssl_error') {
        return {
          ok: false,
          requestedUrl: trimmed,
          resolvedUrl: trimmed,
          usedFallbackWebsite: false,
          usedBackendFetch: false,
          usedAlternativeDns: false,
          recommendExternalBrowser: false,
          cooldownActive: false,
          reason: 'ssl_error',
          userMessage: directRes.message,
          steps,
        };
      }
    } else if (deps.simulateWebViewError) {
      steps.push({
        step: 1,
        name: 'Normal Connection',
        status: 'failed',
        reason: deps.simulateWebViewError.reason,
        durationMs: Date.now() - s1Start,
        detail: deps.simulateWebViewError.message,
      });
    } else {
      steps.push({
        step: 1,
        name: 'Normal Connection',
        status: 'failed',
        reason: sysDns.allReturnedPrivate ? 'isp_dns_failure' : 'dns_error',
        durationMs: Date.now() - s1Start,
        detail: sysDns.error || 'System DNS could not resolve domain.',
      });
    }
  }

  // STEP 2: Diagnose DNS resolution
  const s2Start = Date.now();
  const sysDiag =
    deps.allowLoopbackForTest && net.isIP(hostname)
      ? { ok: true, ips: [hostname], allReturnedPrivate: false }
      : await querySystemDns(hostname, settings.dnsTimeoutMs, deps.dnsDeps?.systemLookup);

  steps.push({
    step: 2,
    name: 'Diagnose DNS Resolution',
    status: sysDiag.ok ? 'passed' : 'failed',
    reason: sysDiag.ok
      ? 'ok'
      : sysDiag.allReturnedPrivate
        ? 'isp_dns_failure'
        : 'dns_error',
    durationMs: Date.now() - s2Start,
    detail: sysDiag.ok
      ? `System DNS resolved: ${sysDiag.ips[0]}`
      : sysDiag.allReturnedPrivate
        ? 'Detected ISP DNS sinkhole returning private IP addresses.'
        : `System DNS failure: ${sysDiag.error || 'NXDOMAIN / timeout'}.`,
  });

  // STEP 3: Retry using approved alternative DNS resolver
  const s3Start = Date.now();
  let usedAlternativeDns = false;
  let altIps: string[] = [];
  if (deps.allowLoopbackForTest && net.isIP(hostname)) {
    altIps = [hostname];
    steps.push({
      step: 3,
      name: 'Retry Alternative DNS',
      status: 'skipped',
      reason: 'ok',
      durationMs: 0,
      detail: 'Skipped alternative DNS for direct IP test target.',
    });
  } else {
    const altSettings: ConnectivitySettings = {
      ...settings,
      preferredDnsProvider:
        settings.preferredDnsProvider !== 'system'
          ? settings.preferredDnsProvider
          : settings.dnsFallbackProvider,
      dnsProtocol: settings.dnsProtocol === 'system' ? 'doh' : settings.dnsProtocol,
    };
    const altDns = await resolveHostWithPolicy(hostname, altSettings, deps.dnsDeps);
    if (altDns.ok && altDns.ips.length > 0) {
      altIps = altDns.ips;
      usedAlternativeDns = !sysDiag.ok;
      steps.push({
        step: 3,
        name: 'Retry Alternative DNS',
        status: 'passed',
        reason: altDns.ispDnsBlocked ? 'isp_dns_failure' : 'ok',
        durationMs: Date.now() - s3Start,
        detail: `${altDns.message} (${altDns.ips[0]})`,
      });
    } else {
      steps.push({
        step: 3,
        name: 'Retry Alternative DNS',
        status: 'failed',
        reason: altDns.reason,
        durationMs: Date.now() - s3Start,
        detail: altDns.message,
      });
    }
  }

  // STEP 4: Check website server availability
  const s4Start = Date.now();
  let serverCheckReason: DiagnosticFailureReason = 'dns_error';
  let serverMessage = 'Skipped server check because no public IP resolved.';
  if (altIps.length > 0 && !cooldown.active) {
    const maxAttempts = 1 + Math.max(0, Math.min(2, settings.retryCount));
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const serverProbe = await probeServerDirect(
        trimmed,
        altIps,
        settings.connectionTimeoutMs,
        deps.allowLoopbackForTest
      );
      serverCheckReason = serverProbe.reason;
      serverMessage = serverProbe.message;
      if (serverProbe.reason === 'ok' && !deps.simulateWebViewError) {
        clearHostCooldown(hostname);
        steps.push({
          step: 4,
          name: 'Check Server Availability',
          status: 'passed',
          reason: 'ok',
          durationMs: Date.now() - s4Start,
          detail: `Server reachable via alternative DNS on attempt ${attempt} (HTTP ${serverProbe.httpStatus}).`,
        });
        return {
          ok: true,
          requestedUrl: trimmed,
          resolvedUrl: trimmed,
          usedFallbackWebsite: false,
          usedBackendFetch: false,
          usedAlternativeDns,
          recommendExternalBrowser: false,
          cooldownActive: false,
          reason: usedAlternativeDns && !sysDiag.ok ? 'isp_dns_failure' : 'ok',
          userMessage: usedAlternativeDns
            ? `Recovered website access using encrypted DNS fallback after ISP DNS failure.`
            : `Connected on retry attempt ${attempt}.`,
          steps,
        };
      }
      if (serverProbe.reason === 'ssl_error') {
        steps.push({
          step: 4,
          name: 'Check Server Availability',
          status: 'failed',
          reason: 'ssl_error',
          durationMs: Date.now() - s4Start,
          detail: serverProbe.message,
        });
        return {
          ok: false,
          requestedUrl: trimmed,
          resolvedUrl: trimmed,
          usedFallbackWebsite: false,
          usedBackendFetch: false,
          usedAlternativeDns,
          recommendExternalBrowser: false,
          cooldownActive: false,
          reason: 'ssl_error',
          userMessage: serverProbe.message,
          steps,
        };
      }
    }
    recordHostFailureForCooldown(hostname, serverCheckReason, serverMessage);
    steps.push({
      step: 4,
      name: 'Check Server Availability',
      status: 'failed',
      reason: serverCheckReason,
      durationMs: Date.now() - s4Start,
      detail: serverMessage,
    });
  } else {
    steps.push({
      step: 4,
      name: 'Check Server Availability',
      status: cooldown.active ? 'skipped' : 'failed',
      reason: cooldown.active ? (cooldown.lastReason ?? 'server_unavailable') : 'dns_error',
      durationMs: Date.now() - s4Start,
      detail: cooldown.active ? 'Host in cooldown after prior failures.' : serverMessage,
    });
  }

  // STEP 5: Authorized backend fetching if supported & enabled
  const s5Start = Date.now();
  let backendFailedReason: DiagnosticFailureReason = serverCheckReason;
  if (!settings.backendFetchEnabled) {
    steps.push({
      step: 5,
      name: 'Authorized Backend Fetch',
      status: 'skipped',
      reason: 'disabled',
      durationMs: 0,
      detail: 'Backend fetching is disabled in Connectivity Settings.',
    });
  } else if (deps.simulateBackendDown) {
    steps.push({
      step: 5,
      name: 'Authorized Backend Fetch',
      status: 'failed',
      reason: 'server_unavailable',
      durationMs: Date.now() - s5Start,
      detail: 'Backend proxy service is unreachable; skipping to fallback source.',
    });
  } else if (altIps.length > 0 && !cooldown.active) {
    const fetchOpts: SafeBackendFetchOptions = {
      method: 'GET',
      pinnedIps: altIps,
      dnsDeps: deps.dnsDeps,
      allowLoopbackForTest: deps.allowLoopbackForTest,
    };
    const fetchRes = await fetchWebsiteViaBackend(trimmed, settings, fetchOpts);
    backendFailedReason = fetchRes.reason;
    if (fetchRes.ok) {
      clearHostCooldown(hostname);
      steps.push({
        step: 5,
        name: 'Authorized Backend Fetch',
        status: 'passed',
        reason: 'ok',
        durationMs: Date.now() - s5Start,
        detail: `Backend fetched HTTP ${fetchRes.statusCode} (${fetchRes.bodyBytes} bytes).`,
      });
      return {
        ok: true,
        requestedUrl: trimmed,
        resolvedUrl: fetchRes.finalUrl,
        usedFallbackWebsite: false,
        usedBackendFetch: true,
        usedAlternativeDns,
        recommendExternalBrowser: false,
        cooldownActive: false,
        reason: deps.simulateWebViewError ? deps.simulateWebViewError.reason : 'ok',
        userMessage: deps.simulateWebViewError
          ? `WebView failed (${deps.simulateWebViewError.message}), recovered cleanly via authorized backend fetch.`
          : `Recovered via authorized backend fetch (HTTP ${fetchRes.statusCode}).`,
        steps,
        fetchResult: fetchRes,
      };
    }
    steps.push({
      step: 5,
      name: 'Authorized Backend Fetch',
      status: 'failed',
      reason: fetchRes.reason,
      durationMs: Date.now() - s5Start,
      detail: fetchRes.userMessage,
    });
  } else {
    steps.push({
      step: 5,
      name: 'Authorized Backend Fetch',
      status: 'skipped',
      reason: cooldown.active ? (cooldown.lastReason ?? 'server_unavailable') : 'dns_error',
      durationMs: 0,
      detail: cooldown.active
        ? 'Skipped backend retry because host cooldown is active.'
        : 'Skipped backend fetch because DNS did not resolve.',
    });
  }

  // STEP 6: Try configured fallback website/source
  const s6Start = Date.now();
  const fallbackUrl = settings.fallbackWebsiteUrl.trim();
  if (fallbackUrl && isPermittedTargetUrl(fallbackUrl, deps.allowLoopbackForTest) && fallbackUrl !== trimmed) {
    const fbFetch = settings.backendFetchEnabled && !deps.simulateBackendDown
      ? await fetchWebsiteViaBackend(fallbackUrl, settings, {
          method: 'HEAD',
          dnsDeps: deps.dnsDeps,
          allowLoopbackForTest: deps.allowLoopbackForTest,
        })
      : await (async () => {
          const fbDiag = await diagnoseWebsiteConnection(fallbackUrl, settings, deps);
          return {
            ok: fbDiag.ok,
            finalUrl: fallbackUrl,
            statusCode: fbDiag.httpStatus ?? 0,
            reason: fbDiag.reason,
            userMessage: fbDiag.userMessage,
            responseTimeMs: fbDiag.responseTimeMs,
            url: fallbackUrl,
            contentType: '',
            bodyBytes: 0,
            fromCache: false,
            redirected: false,
            redirectCount: 0,
          };
        })();

    if (fbFetch.ok) {
      steps.push({
        step: 6,
        name: 'Fallback Website Source',
        status: 'passed',
        reason: 'ok',
        durationMs: Date.now() - s6Start,
        detail: `Connected to configured fallback source (${fallbackUrl}, HTTP ${fbFetch.statusCode}).`,
      });
      steps.push({
        step: 7,
        name: 'Final Diagnostic Outcome',
        status: 'passed',
        reason: 'ok',
        durationMs: 0,
        detail: 'Primary target failed; fallback website active.',
      });
      return {
        ok: true,
        requestedUrl: trimmed,
        resolvedUrl: fbFetch.finalUrl || fallbackUrl,
        usedFallbackWebsite: true,
        usedBackendFetch: settings.backendFetchEnabled && !deps.simulateBackendDown,
        usedAlternativeDns,
        recommendExternalBrowser: Boolean(deps.simulateWebViewError),
        cooldownActive: cooldown.active,
        reason: backendFailedReason,
        userMessage: `Primary site is unavailable (${serverMessage}); switched to configured fallback source.`,
        steps,
        fetchResult: fbFetch,
      };
    }

    steps.push({
      step: 6,
      name: 'Fallback Website Source',
      status: 'failed',
      reason: fbFetch.reason,
      durationMs: Date.now() - s6Start,
      detail: `Fallback website also failed: ${fbFetch.userMessage}`,
    });
  } else {
    steps.push({
      step: 6,
      name: 'Fallback Website Source',
      status: 'skipped',
      reason: 'disabled',
      durationMs: 0,
      detail: fallbackUrl
        ? 'Fallback website matches primary URL or is unsafe.'
        : 'No fallback website configured.',
    });
  }

  // STEP 7: Meaningful failure message
  const finalReason = deps.simulateWebViewError?.reason || backendFailedReason || 'server_unavailable';
  const finalUserMessage = deps.simulateWebViewError
    ? `WebView could not load this page (${deps.simulateWebViewError.message}). Open in external browser as fallback.`
    : serverMessage !== 'Skipped server check because no public IP resolved.'
      ? `${serverMessage} Fallback source was also unavailable.`
      : `Could not resolve or reach ${hostname}. Check internet connectivity, DNS settings, or try again later.`;

  steps.push({
    step: 7,
    name: 'Final Diagnostic Outcome',
    status: 'failed',
    reason: finalReason,
    durationMs: 0,
    detail: finalUserMessage,
  });

  appendConnectivityLog({
    level: 'error',
    category: 'fallback',
    target: trimmed,
    reason: finalReason,
    message: finalUserMessage,
  });

  return {
    ok: false,
    requestedUrl: trimmed,
    resolvedUrl: trimmed,
    usedFallbackWebsite: false,
    usedBackendFetch: false,
    usedAlternativeDns,
    recommendExternalBrowser: Boolean(deps.simulateWebViewError),
    cooldownActive: cooldown.active,
    reason: finalReason,
    userMessage: finalUserMessage,
    steps,
  };
}
