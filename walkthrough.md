# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Keystore Password | `.github/workflows/build-apk.yml` | 71 | Public CI workflow fell back to a literal passphrase (`mxstudio_release_2026`) when generating release keystores. | High | Fixed | Removed the hardcoded password fallback, required configured secrets when decoding `ANDROID_KEYSTORE_BASE64`, generated random ephemeral passphrases via `openssl rand -hex 24` otherwise, and masked values with `::add-mask::`. |
| Active HTML/SVG Relay via Stream & Download Proxy | `server.ts` | 894, 2102 | `/api/proxy-stream` and `/api/download-video` forwarded upstream `Content-Type` headers without blocking HTML, SVG, or JavaScript payloads under the app origin. | High | Fixed | Blocked active scriptable MIME types (`text/html`, `image/svg+xml`, `application/xhtml+xml`, JS), sniffed initial response bytes for HTML/SVG tags, and enforced `Content-Security-Policy: default-src 'none'; sandbox` plus `X-Content-Type-Options: nosniff`. |
| Manifest Attribute Breakout | `src/utils/liveTv.ts` | 1283 | Malformed or blocked target URLs inside remote `.m3u8` / `.mpd` manifests were returned verbatim inside quoted attributes and `<BaseURL>` elements. | Medium | Fixed | Dropped invalid `<BaseURL>` tags and stripped/XML-escaped quote, newline, and angle-bracket characters on unsafe fallback values. |
| Saved Runtime Proxy DNS Rebinding Check | `server.ts` | 1997 | `/api/live-tv/proxy/test` only ran DNS IP validation when a new proxy URL was posted in the body, skipping re-validation on saved runtime/env proxy strings and allowing automatic redirects on the IP lookup request. | Medium | Fixed | Re-validated saved runtime proxy URLs with `assertSafeProxyUrlWithDns` before creating an upstream dispatcher and enforced `redirect: 'manual'`. |
| Sensitive URL Credential & Path Leakage in Errors | `src/utils/ssrfGuard.ts`, `server.ts`, `src/movies/moviesServerRouter.ts` | 1181, 2378 | Raw exception messages from upstream fetch/extractor failures were returned in JSON responses and could reveal proxy credentials, signed token parameters, or local file paths. | Medium | Fixed | Added `sanitizeErrorMessage` in `src/utils/ssrfGuard.ts` to redact embedded URL credentials, token/key query parameters, and local filesystem paths across API error handlers. |
| Desktop Top-Level Navigation Escape | `electron/main.cjs` | 183 | `setWindowOpenHandler` handled popups, but top-level navigation of the main `BrowserWindow` lacked a `will-navigate` origin check. | Medium | Fixed | Added a `will-navigate` listener pinning the desktop window strictly to the local server origin and delegating safe external links to the OS browser. |
| Local File Rename Path Traversal | `android/app/src/main/java/com/mxclone/player/data/MediaScanner.kt` | 287 | `renameMediaItem` passed user-supplied names directly to `File(parentFile, diskName)` without rejecting `/` or `..` sequences. | Medium | Fixed | Sanitized path separators and control characters, rejected `..` segments, and verified `targetFile.canonicalFile.parentFile == parentDir.canonicalFile` prior to renaming. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Environment & Secret Management | `.env.example` | All third-party API keys (`TMDB_API_KEY`, `YOUTUBE_API_KEY`, `GEMINI_API_KEY`, `LIVE_TV_UPSTREAM_PROXY`) are empty placeholders loaded strictly from environment variables on the server. |
| Outbound SSRF Defense (Web) | `src/utils/ssrfGuard.ts` | Validates HTTP/HTTPS scheme, rejects embedded URL credentials, resolves DNS records (`dns.promises.lookup`), blocks loopback/RFC1918/CGNAT/link-local/metadata ranges, and re-checks every HTTP redirect hop manually. |
| Upstream Proxy Input Validation | `src/utils/liveTvProxyDispatcher.ts` | Masks saved credentials in public API responses (`maskProxyUrl`), enforces `http:`/`https:`/`socks5:` schemes, and runs DNS resolution checks against private targets before saving runtime proxies. |
| Native HTTP Client Hardening (Android) | `android/app/src/main/java/com/mxclone/player/movies/MoviesNetworkClient.kt` | Uses Cloudflare DoH (1.1.1.1) and blocks loopback, RFC1918, carrier-grade NAT (`100.64.0.0/10`), and link-local destinations across custom streams and movie resolvers. |
| Internal Intent Access Control (Android) | `android/app/src/main/java/com/mxclone/player/ui/PlayerActivity.kt` | Ignores untrusted external `extra_*` header/DRM/playlist overrides unless cryptographically stamped by `InternalIntentGuard`, and enforces safe URI schemes before playback. |

---

## PoC Verification

### 1. Removed Hardcoded CI Keystore Password
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Passphrase in Public CI Workflow |
| Impact | High |
| Affected File | `.github/workflows/build-apk.yml:71` |
| Test Scenario | Inspect CI keystore step when `ANDROID_KEYSTORE_BASE64` is supplied without secrets or omitted in public PR builds. |

#### How It Was Fixed
Removed the `mxstudio_release_2026` default passphrase completely. Configured keystore secrets now fail fast if missing, while ephemeral CI builds generate a 192-bit random passphrase at runtime and mask it in workflow logs.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | CI workflow enters `Prepare Release Keystore` in `.github/workflows/build-apk.yml` | Checks `KEYSTORE_B64` presence |
| 2 | If `KEYSTORE_B64` is set without `KS_PASS`/`KEY_PASS`, shell exits with status `1` | Fails safely without weak defaults |
| 3 | If `KEYSTORE_B64` is empty, `openssl rand -hex 24` creates a one-time secret masked via `::add-mask::` | **Handled Safely** |

#### Conclusion
**Fix Verified** - No static signing password exists anywhere in the repository or build workflow.

---

### 2. Active HTML/SVG Relay Blocked in `/api/proxy-stream`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Same-Origin Script Execution via Media Proxy |
| Impact | High |
| Affected File | `server.ts:2095` |
| Test Scenario | Request `GET /api/proxy-stream?url=https://example.com/payload.html` returning `Content-Type: text/html` or masquerading `text/plain` with `<script>alert(1)</script>`. |

#### How It Was Fixed
Applied `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox` on all proxy responses, rejected active HTML/SVG/JS MIME types via `isBlockedActiveMime`, and inspected the first chunk for `<!doctype html>`, `<html`, `<script`, or `<svg` tags.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `/api/proxy-stream` (`server.ts:2054`) and passes SSRF check | Upstream response headers received |
| 2 | `isBlockedActiveMime(upstreamType)` or first-chunk tag check (`/^<!doctype\s+html\b|^<html\b.../` at `server.ts:2188`) matches | Upstream stream cancelled immediately |
| 3 | Server returns HTTP `415 Unsupported Media Type` with `CSP sandbox` and `nosniff` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Upstream HTML, SVG, or script payloads cannot execute under MX Studio's origin.

---

### 3. Manifest Breakout Blocked in `rewriteDashManifestUrls` & `rewriteHlsManifestUrls`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Manifest Attribute Injection Fallback |
| Impact | Medium |
| Affected File | `src/utils/liveTv.ts:1271` |
| Test Scenario | Upstream MPD containing `<BaseURL>javascript:alert(1)</BaseURL>` and `media="http://169.254.169.254/foo&quot;><script>alert(1)</script>"`. |

#### How It Was Fixed
Malicious `<BaseURL>` elements that fail `isSafeExternalHttpUrl` are discarded (`return ''`), and unsafe fallback URLs have quotes, newlines, and angle brackets stripped and XML-encoded via `escapeXmlAttrValue`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Upstream manifest reaches `rewriteDashManifestUrls` (`src/utils/liveTv.ts:1330`) | `<BaseURL>` fails `isSafeExternalHttpUrl` and is removed |
| 2 | `wrapDashUrl` rejects metadata IP `169.254.169.254` (`isSafeExternalHttpUrl` returns `false`) | Fallback passes through `sanitizeManifestFallbackToken` + `escapeXmlAttrValue` |
| 3 | Output XML contains zero unescaped quotes or `<script>` tags | **Handled Safely** |

#### Conclusion
**Fix Verified** - Untrusted `.m3u8` and `.mpd` manifests cannot inject attributes or elements during rewriting.

---

### 4. Local File Rename Path Traversal Blocked in Android `MediaScanner`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Relative Path Traversal on File Rename |
| Impact | Medium |
| Affected File | `android/app/src/main/java/com/mxclone/player/data/MediaScanner.kt:287` |
| Test Scenario | User enters `../../sensitive.mp4` into the rename dialog for `/storage/emulated/0/Movies/clip.mp4`. |

#### How It Was Fixed
Replaced path separators and control characters before validating that `..` segments are absent, then checked that `targetFile.canonicalFile.parentFile == parentDir.canonicalFile` before invoking `File.renameTo`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `renameMediaItem` receives `rawNewTitle = "../../sensitive.mp4"` (`MediaScanner.kt:287`) | `/` replaced with `_`, yielding `_.._.._sensitive.mp4` |
| 2 | `sanitizedInput.contains("..")` evaluates to `true` | Returns `RenameOutcome.Failed("Invalid file name.")` immediately |
| 3 | Even for edge filenames, `targetFile.canonicalFile.parentFile == parentDir.canonicalFile` blocks cross-directory writes | **Handled Safely** |

#### Conclusion
**Fix Verified** - Renamed media files are strictly confined to their original parent folder.
