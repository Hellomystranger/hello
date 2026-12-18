export type QueueEntry = {
  socketId: string;
  userId: string;
  publicId: string;
  interests: string[];
};

export class MatchingQueue {
  private entries = new Map<string, QueueEntry>();
  private blocked = new Map<string, Set<string>>();

  setBlock(userId: string, blockedId: string) {
    if (!this.blocked.has(userId)) this.blocked.set(userId, new Set());
    this.blocked.get(userId)!.add(blockedId);
  }

  isBlocked(a: string, b: string) {
    return this.blocked.get(a)?.has(b) || this.blocked.get(b)?.has(a) || false;
  }

  add(entry: QueueEntry) {
    if (this.entries.has(entry.socketId)) this.entries.delete(entry.socketId);
    this.entries.set(entry.socketId, entry);
  }

  remove(socketId: string) {
    this.entries.delete(socketId);
  }

  findFor(entry: QueueEntry): QueueEntry | undefined {
    const candidates = [...this.entries.values()].filter(
      candidate =>
        candidate.socketId !== entry.socketId &&
        candidate.userId !== entry.userId &&
        !this.isBlocked(candidate.userId, entry.userId),
    );

    if (!candidates.length) return undefined;

    if (entry.interests.length) {
      const scored = candidates
        .map(candidate => ({
          candidate,
          score: candidate.interests.filter(i => entry.interests.includes(i)).length,
        }))
        .sort((a, b) => b.score - a.score);
      if (scored[0].score > 0) return scored[0].candidate;
    }
    return candidates[0];
  }

  get size() {
    return this.entries.size;
  }

  clear() {
    this.entries.clear();
  }
}
