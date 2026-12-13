import { describe, expect, test } from "bun:test";
import { countUnread, readRowStates, rowTime, unreadLabel, untilMidnight } from "./list-row-marks";

const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes).getTime();
const clock = (ms: number) => {
  const date = new Date(ms);
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
};

describe("rowTime", () => {
  // Thursday 3 December 2026, 14:00.
  const now = at(3, 14);
  test("today's time, Yesterday, a weekday this week, else a short date", () => {
    expect(rowTime(at(3, 9, 41), now, "en-US", clock)).toBe("9:41");
    expect(rowTime(at(2, 23, 59), now, "en-US", clock)).toBe("Yesterday");
    expect(rowTime(at(1, 8), now, "en-US", clock)).toBe("Tuesday");
    const october = new Date(2026, 9, 27, 8).getTime();
    expect(rowTime(october, now, "en-US", clock)).toBe("10/27/26");
    expect(rowTime(october, now, "en-GB", clock)).toBe("27/10/2026");
  });
  test("other languages: their own words, capitalized at the start of the row", () => {
    expect(rowTime(at(2, 8), now, "nb-NO", clock)).toBe("I går");
    expect(rowTime(at(2, 8), now, "de-DE", clock)).toBe("Gestern");
    expect(rowTime(at(1, 8), now, "fr-FR", clock)).toBe("mardi");
  });
  test("a clock running ahead still counts as today", () => {
    expect(rowTime(at(3, 15), now, "en-US", clock)).toBe("15:00");
  });
});

test("the next midnight is when a row's day changes", () => {
  expect(untilMidnight(at(3, 23, 30))).toBe(30 * 60_000);
});

test("unread messages are others' after the read watermark", () => {
  const message = (at: number, sender: string | null, admin = false) => ({ sender, at, admin });
  // Newest first, as Messenger's database returns them.
  const messages = [
    message(9, "2"),
    message(8, "1"),
    message(7, "2", true),
    message(6, "3"),
    message(5, "2"),
  ];
  expect(countUnread(messages, 5, "1")).toBe(2);
  expect(countUnread(messages, 9, "1")).toBeNull();
  expect(countUnread([], 0, "1")).toBeNull();
  // Counting stops past what a row shows ("99+").
  const many = Array.from({ length: 150 }, (_, index) => message(1000 - index, "2"));
  expect(countUnread(many, 0, "1")).toBe(100);
  // A read that ends before the watermark can't give an exact count…
  const own = Array.from({ length: 150 }, (_, index) => message(1000 - index, "1"));
  const theirs = Array.from({ length: 50 }, (_, index) => message(800 - index, "2"));
  expect(countUnread([...own, ...theirs], 0, "1", false)).toBeNull();
  // …unless it reached the watermark, or counted past what a row shows.
  expect(countUnread([...own, ...theirs], 760, "1", false)).toBe(40);
  expect(countUnread(many, 0, "1", false)).toBe(100);
});

test("a row's label is the count, capped, or a dot when it can't be counted", () => {
  expect(unreadLabel(false)).toBeNull();
  expect(unreadLabel(3)).toBe("3");
  expect(unreadLabel(100)).toBe("99+");
  expect(unreadLabel(null)).toBe("•");
});

describe("readRowStates", () => {
  const threads: Record<string, unknown> = {
    "1": {
      unread: true,
      lastActivityTimestampMs: 900,
      lastReadWatermarkTimestampMs: 500,
      threadType: "one",
    },
    "2": {
      unread: false,
      lastActivityTimestampMs: 800,
      lastReadWatermarkTimestampMs: 800,
      threadType: "group",
    },
    "3": { unread: true, lastActivityTimestampMs: 700, lastReadWatermarkTimestampMs: 600 },
    // Never read: no message reaches the watermark.
    "5": { unread: true, lastActivityTimestampMs: 600, lastReadWatermarkTimestampMs: 0 },
    "6": { unread: true, lastActivityTimestampMs: 500, lastReadWatermarkTimestampMs: 0 },
  };
  const messages: Record<string, unknown[]> = {
    "1": [
      { senderId: "2", timestampMs: 900 },
      { senderId: "9", timestampMs: 800 },
      { senderId: "2", timestampMs: 700, isAdminMessage: true },
      { senderId: "2", timestampMs: 400 },
    ],
    "5": [
      { senderId: "2", timestampMs: 600 },
      { senderId: "2", timestampMs: 550 },
    ],
    "6": [{ senderId: "2", timestampMs: 500 }],
  };
  // The database holds chat 5 from its start; chat 6 only its newest messages.
  const ranges: Record<string, unknown[]> = {
    "5": [{ hasMoreBefore: false }],
    "6": [{ hasMoreBefore: true }],
  };
  const modules: Record<string, unknown> = {
    LSDatabaseSingleton: {
      LSDatabaseSingleton: Promise.resolve({
        tables: { threads: { get: async (key: unknown) => threads[String(key)] }, messages: {} },
      }),
    },
    I64: { of_string: (value: string) => value, to_string: (value: unknown) => String(value) },
    MWPIsThreadUnread: { isThreadUnreadForViewer: (thread: { unread?: unknown }) => thread.unread },
    LSMessagingThreadTypeUtil: {
      isOneToOne: (type: unknown) => type === "one",
      isGroup: (type: unknown) => type === "group",
    },
    ReQL: {
      fromTableDescending: () => ({
        getKeyRange: (key: string) => ({ take: () => key }),
      }),
      fromTableAscending: () => ({ getKeyRange: (key: string) => ({ ranges: key }) }),
      toArrayAsync: async (query: string | { ranges: string }) =>
        typeof query === "string" ? (messages[query] ?? []) : (ranges[query.ranges] ?? []),
    },
  };
  const load = (name: string) => modules[name];

  test("counts unread chats and gives every known chat its last activity", async () => {
    const states = await readRowStates(["1", "2", "3", "4", "5", "6", "x"], load, "9");
    expect(states).toEqual(
      new Map([
        ["1", { unread: 1, activity: 900, kind: "direct" }],
        ["2", { unread: false, activity: 800, kind: "group" }],
        // Unread, but Messenger holds none of its new messages.
        ["3", { unread: null, activity: 700, kind: null }],
        // Held from its start, so every message counts…
        ["5", { unread: 2, activity: 600, kind: null }],
        // …but not when older messages may be missing.
        ["6", { unread: null, activity: 500, kind: null }],
      ]),
    );
  });

  test("reads the rest when Messenger's thread-type tests are missing", async () => {
    const untyped = (name: string) =>
      name === "LSMessagingThreadTypeUtil" ? undefined : modules[name];
    const states = await readRowStates(["2"], untyped, "9");
    expect(states?.get("2")).toEqual({ unread: false, activity: 800, kind: null });
  });

  test("is null without Messenger's database or its unread test", async () => {
    expect(await readRowStates(["1"], undefined, "9")).toBeNull();
    const broken = (name: string) => (name === "MWPIsThreadUnread" ? {} : modules[name]);
    expect(await readRowStates(["1"], broken, "9")).toBeNull();
  });
});
