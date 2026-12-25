export type DnsProtocol = 'system' | 'doh' | 'dot';

export type DnsProviderId =
  | 'system'
  | 'cloudflare'
  | 'google'
  | 'quad9'
  | 'adguard';

export type DiagnosticFailureReason =
  | 'ok'
  | 'dns_error'
  | 'isp_dns_failure'
  | 'timeout'
  | 'ssl_error'
  | 'http_error'
  | 'connection_refused'
  | 'network_unavailable'
  | 'webview_incompat'
  | 'server_unavailable'
  | 'ssrf_blocked'
  | 'disabled'
  | 'unknown';

export type HealthComponentStatus = 'ok' | 'degraded' | 'failed' | 'unknown';
export type WebsiteOverallStatus = 'healthy' | 'degraded' | 'down' | 'unknown';

export interface DnsProviderDescriptor {
  id: DnsProviderId;
  label: string;
  description: string;
  dohEndpoint?: string;
  dotHost?: string;
  dotPort?: number;
  dotServername?: string;
  supportsDoh: boolean;
  supportsDot: boolean;
  trusted: boolean;
}

export interface ConnectivitySettings {
  masterEnabled: boolean;
  preferredDnsProvider: DnsProviderId;
  dnsProtocol: DnsProtocol;
  dnsFallbackEnabled: boolean;
  dnsFallbackProvider: DnsProviderId;
  dnsTimeoutMs: number;
  connectionTimeoutMs: number;
  retryCount: number;
  backendFetchEnabled: boolean;
  webViewDebugging: boolean;
  healthMonitorEnabled: boolean;
  healthMonitorIntervalSec: number;
  fallbackWebsiteUrl: string;
  monitoredWebsites: string[];
}

export interface DnsResolutionResult {
  ok: boolean;
  hostname: string;
  ips: string[];
  providerUsed: DnsProviderId;
  protocolUsed: DnsProtocol;
  usedFallback: boolean;
  ispDnsBlocked: boolean;
  latencyMs: number;
  reason: DiagnosticFailureReason;
  message: string;
}

export interface DnsProviderHealth {
  providerId: DnsProviderId;
  label: string;
  protocol: DnsProtocol;
  healthy: boolean;
  latencyMs: number;
  resolvedSampleIp?: string;
  error?: string;
  checkedAt: number;
}

export interface ConnectionDiagnosticResult {
  ok: boolean;
  url: string;
  hostname: string;
  reason: DiagnosticFailureReason;
  userMessage: string;
  technicalSummary: string;
  httpStatus?: number;
  responseTimeMs: number;
  dns: {
    status: HealthComponentStatus;
    ips: string[];
    providerUsed: DnsProviderId;
    protocolUsed: DnsProtocol;
    usedFallback: boolean;
    ispDnsBlocked: boolean;
    latencyMs: number;
    message: string;
  };
  ssl: {
    status: HealthComponentStatus;
    verified: boolean;
    protocol?: string;
    subjectCN?: string;
    validTo?: string;
    message: string;
  };
  server: {
    status: HealthComponentStatus;
    reachable: boolean;
    httpStatus?: number;
    message: string;
  };
  checkedAt: number;
}

export interface FallbackStepTrace {
  step: number;
  name: string;
  status: 'passed' | 'failed' | 'skipped';
  reason: DiagnosticFailureReason;
  durationMs: number;
  detail: string;
}

export interface BackendFetchResponse {
  ok: boolean;
  url: string;
  finalUrl: string;
  statusCode: number;
  contentType: string;
  bodyText?: string;
  bodyBytes: number;
  fromCache: boolean;
  redirected: boolean;
  redirectCount: number;
  reason: DiagnosticFailureReason;
  userMessage: string;
  responseTimeMs: number;
  diagnostic?: ConnectionDiagnosticResult;
}

export interface FallbackConnectionResult {
  ok: boolean;
  requestedUrl: string;
  resolvedUrl: string;
  usedFallbackWebsite: boolean;
  usedBackendFetch: boolean;
  usedAlternativeDns: boolean;
  recommendExternalBrowser: boolean;
  cooldownActive: boolean;
  reason: DiagnosticFailureReason;
  userMessage: string;
  steps: FallbackStepTrace[];
  diagnostic?: ConnectionDiagnosticResult;
  fetchResult?: BackendFetchResponse;
}

export interface WebsiteHealthRecord {
  url: string;
  hostname: string;
  status: WebsiteOverallStatus;
  dnsStatus: HealthComponentStatus;
  sslStatus: HealthComponentStatus;
  serverStatus: HealthComponentStatus;
  httpStatus?: number;
  responseTimeMs: number;
  ispDnsBlocked: boolean;
  lastCheckedAt: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  consecutiveFailures: number;
  errorCode: DiagnosticFailureReason | null;
  errorMessage: string | null;
}

export interface ConnectivityLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  category: 'dns' | 'diagnostic' | 'fetch' | 'fallback' | 'monitor' | 'webview' | 'settings';
  target?: string;
  reason: DiagnosticFailureReason;
  message: string;
  durationMs?: number;
}
