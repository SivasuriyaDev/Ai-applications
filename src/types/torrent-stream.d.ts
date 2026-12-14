declare module 'torrent-stream' {
  import type { EventEmitter } from 'events';

  export interface TorrentStreamFile {
    name: string;
    path: string;
    length: number;
    offset: number;
    select: () => void;
    deselect: () => void;
    createReadStream: (opts?: { start?: number; end?: number }) => NodeJS.ReadableStream;
  }

  export interface TorrentStreamEngine extends EventEmitter {
    infoHash: string;
    files: TorrentStreamFile[];
    torrent: unknown;
    swarm: {
      wires: unknown[];
      downloadSpeed: () => number;
      uploadSpeed: () => number;
    };
    ready: (cb: () => void) => void;
    destroy: (cb?: () => void) => void;
  }

  export interface TorrentStreamOptions {
    connections?: number;
    uploads?: number | false;
    tmp?: string;
    name?: string;
    path?: string;
    verify?: boolean;
    dht?: boolean;
    tracker?: boolean;
    trackers?: string[];
  }

  function torrentStream(
    magnetOrBuffer: string | Buffer,
    opts?: TorrentStreamOptions,
    cb?: (engine: TorrentStreamEngine) => void
  ): TorrentStreamEngine;

  export default torrentStream;
}
