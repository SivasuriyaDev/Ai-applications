import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

let cachedFfmpegBin: string | null = null;
let cachedFfprobeBin: string | null = null;
let cachedFfmpegAvailable: boolean | null = null;

/**
 * Searches for FFmpeg across standard environment variables, project bins,
 * Winget / Chocolatey / Scoop Windows paths, and Linux/macOS standard directories.
 */
export function findFfmpegBin(): string {
  if (cachedFfmpegBin) return cachedFfmpegBin;

  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    cachedFfmpegBin = envPath;
    return envPath;
  }

  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'ffmpeg.exe' : 'ffmpeg';

  const candidates: string[] = [
    // Project local bin
    path.join(process.cwd(), 'bin', exeName),
    path.join(process.cwd(), exeName),
  ];

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const userProfile = process.env.USERPROFILE || '';

    candidates.push(
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
      path.join(programFiles, 'ffmpeg', 'bin', 'ffmpeg.exe'),
      path.join(programFiles, 'Gyan', 'FFmpeg', 'bin', 'ffmpeg.exe'),
      path.join(programFilesX86, 'ffmpeg', 'bin', 'ffmpeg.exe'),
      'C:\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
      path.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe')
    );
  } else {
    candidates.push(
      '/usr/bin/ffmpeg',
      '/usr/local/bin/ffmpeg',
      '/opt/homebrew/bin/ffmpeg',
      '/opt/local/bin/ffmpeg'
    );
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      try {
        const stat = fs.statSync(c);
        if (stat.isFile()) {
          cachedFfmpegBin = c;
          return c;
        }
      } catch {
        // Continue searching
      }
    }
  }

  // Fallback to system PATH resolution
  cachedFfmpegBin = exeName;
  return exeName;
}

/**
 * Searches for FFprobe across standard environment variables, project bins,
 * Winget / Chocolatey / Scoop Windows paths, and Linux/macOS standard directories.
 */
export function findFfprobeBin(): string {
  if (cachedFfprobeBin) return cachedFfprobeBin;

  const envPath = process.env.FFPROBE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    cachedFfprobeBin = envPath;
    return envPath;
  }

  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'ffprobe.exe' : 'ffprobe';

  const candidates: string[] = [
    path.join(process.cwd(), 'bin', exeName),
    path.join(process.cwd(), exeName),
  ];

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const userProfile = process.env.USERPROFILE || '';

    candidates.push(
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffprobe.exe'),
      path.join(programFiles, 'ffmpeg', 'bin', 'ffprobe.exe'),
      path.join(programFiles, 'Gyan', 'FFmpeg', 'bin', 'ffprobe.exe'),
      path.join(programFilesX86, 'ffmpeg', 'bin', 'ffprobe.exe'),
      'C:\\ffmpeg\\bin\\ffprobe.exe',
      'C:\\ProgramData\\chocolatey\\bin\\ffprobe.exe',
      path.join(userProfile, 'scoop', 'shims', 'ffprobe.exe')
    );
  } else {
    candidates.push(
      '/usr/bin/ffprobe',
      '/usr/local/bin/ffprobe',
      '/opt/homebrew/bin/ffprobe',
      '/opt/local/bin/ffprobe'
    );
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      try {
        const stat = fs.statSync(c);
        if (stat.isFile()) {
          cachedFfprobeBin = c;
          return c;
        }
      } catch {
        // Continue searching
      }
    }
  }

  cachedFfprobeBin = exeName;
  return exeName;
}

/**
 * Checks whether FFmpeg can be executed successfully on the host.
 */
export async function isFfmpegAvailable(): Promise<boolean> {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  const bin = findFfmpegBin();
  try {
    const { stdout, stderr } = await execFileAsync(bin, ['-version'], { timeout: 3000 });
    const output = `${stdout || ''} ${stderr || ''}`;
    const ok = output.toLowerCase().includes('ffmpeg version');
    cachedFfmpegAvailable = ok;
    return ok;
  } catch {
    cachedFfmpegAvailable = false;
    return false;
  }
}

/**
 * Determines whether a probed video track can be safely passed to browser/Electron without transcoding.
 * Browser/Electron HTML5 video only natively decodes 8-bit H.264 (yuv420p / yuvj420p) reliably.
 * 10-bit color, HEVC/H.265, VC-1, MPEG-2, or high-tier AV1 require software transcoding.
 */
export function inferCanCopyVideoFromCodec(codecName?: string, pixFmt?: string): boolean {
  if (!codecName) return false;
  const c = codecName.toLowerCase().trim();
  if (c !== 'h264' && c !== 'avc' && c !== 'avc1') {
    return false;
  }
  if (!pixFmt) return true;
  const p = pixFmt.toLowerCase().trim();
  // 10-bit, 12-bit, 4:2:2, or 4:4:4 profiles are unsupported in browser HTML5 hardware paths
  if (p.includes('10') || p.includes('12') || p.includes('422') || p.includes('444')) {
    return false;
  }
  return p === 'yuv420p' || p === 'yuvj420p';
}

/**
 * Resets cached paths for test isolation.
 */
export function _resetFfmpegResolverCacheForTests(): void {
  cachedFfmpegBin = null;
  cachedFfprobeBin = null;
  cachedFfmpegAvailable = null;
}
