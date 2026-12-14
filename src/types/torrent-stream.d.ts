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

  export interface TorrentStreamWire {
    amChoking?: boolean;
    peerChoking?: boolean;
    peerInterested?: boolean;
    choke?: () => void;
    unchoke?: () => void;
    uploadSpeed?: () => number;
    downloadSpeed?: () => number;
  }

  export interface TorrentStreamEngine extends EventEmitter {
    infoHash: string;
    files: TorrentStreamFile[];
    torrent: { pieceLength?: number; pieces?: unknown[]; length?: number } | null;
    select?: (from: number, to: number, priority?: number | boolean, notify?: () => void) => void;
    deselect?: (from: number, to: number, priority?: number | boolean) => void;
    swarm: {
      wires: TorrentStreamWire[];
      downloaded?: number;
      uploaded?: number;
      downloadSpeed: () => number;
      uploadSpeed: () => number;
      on?: (event: string, listener: (...args: unknown[]) => void) => void;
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
    pex?: boolean;
    encryption?: boolean;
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
