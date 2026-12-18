import { describe, expect, it } from "vitest";
import { MatchingQueue } from "./matching";

function entry(socketId: string, userId: string, interests: string[] = []) {
  return { socketId, userId, publicId: `Stranger-${socketId}`, interests };
}

describe("MatchingQueue", () => {
  it("matches two different users", () => {
    const queue = new MatchingQueue();
    queue.add(entry("s1", "u1"));
    expect(queue.findFor(entry("s2", "u2"))?.socketId).toBe("s1");
  });

  it("never matches a socket or user with itself", () => {
    const queue = new MatchingQueue();
    const first = entry("s1", "u1");
    queue.add(first);
    expect(queue.findFor(first)).toBeUndefined();
  });

  it("prioritizes shared interests", () => {
    const queue = new MatchingQueue();
    queue.add(entry("s1", "u1", ["Music"]));
    queue.add(entry("s2", "u2", ["Gaming"]));
    expect(queue.findFor(entry("s3", "u3", ["Music"]))?.socketId).toBe("s1");
  });

  it("does not match blocked users", () => {
    const queue = new MatchingQueue();
    queue.add(entry("s1", "u1"));
    queue.setBlock("u1", "u2");
    expect(queue.findFor(entry("s2", "u2"))).toBeUndefined();
  });

  it("can remove waiting users", () => {
    const queue = new MatchingQueue();
    queue.add(entry("s1", "u1"));
    queue.remove("s1");
    expect(queue.size).toBe(0);
  });
});
