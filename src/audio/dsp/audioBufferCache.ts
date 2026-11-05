/** Byte-bounded LRU; eviction never disconnects buffers held by playing sources. */
export class AudioBufferCache {
  private buffers = new Map<string, AudioBuffer>();
  private bytes = 0;

  constructor(private readonly maxBytes: () => number) {}

  get(key: string): AudioBuffer | undefined {
    const buffer = this.buffers.get(key);
    if (buffer) {
      this.buffers.delete(key);
      this.buffers.set(key, buffer);
    }
    return buffer;
  }

  has(key: string): boolean {
    return this.buffers.has(key);
  }

  set(key: string, buffer: AudioBuffer): void {
    const previous = this.buffers.get(key);
    if (previous) {
      this.bytes -= this.byteLength(previous);
      this.buffers.delete(key);
    }
    const bytes = this.byteLength(buffer);
    const limit = this.maxBytes();
    if (bytes > limit) return;
    while (this.bytes + bytes > limit) {
      const oldest = this.buffers.entries().next().value;
      if (!oldest) break;
      this.buffers.delete(oldest[0]);
      this.bytes -= this.byteLength(oldest[1]);
    }
    this.buffers.set(key, buffer);
    this.bytes += bytes;
  }

  entries(): MapIterator<[string, AudioBuffer]> {
    return this.buffers.entries();
  }

  clear(): void {
    this.buffers.clear();
    this.bytes = 0;
  }

  private byteLength(buffer: AudioBuffer): number {
    return buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
  }
}
