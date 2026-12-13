import { describe, expect, test } from "bun:test";
import { closeChat, MAX_OPEN_CHATS, type OpenChat, openChat } from "./open-chats";

const chat = (id: string, name = "", kind: OpenChat["kind"] = null): OpenChat => ({
  id,
  name,
  kind,
});

describe("openChat", () => {
  test("adds new chats at the end, in the order they were opened", () => {
    const chats = openChat(openChat([], chat("1", "Ann")), chat("2", "Bo"));
    expect(chats.map((open) => open.id)).toEqual(["1", "2"]);
  });

  test("fills in a known chat's name and kind without moving it", () => {
    const start = [chat("1"), chat("2", "Bo")];
    const chats = openChat(start, chat("1", "Ann", "group"));
    expect(chats).toEqual([chat("1", "Ann", "group"), chat("2", "Bo")]);
    // An unknown name or kind keeps what was known.
    expect(openChat(chats, chat("1"))).toBe(chats);
  });

  test("drops the oldest past the limit", () => {
    let chats: OpenChat[] = [];
    for (let i = 0; i <= MAX_OPEN_CHATS; i++) chats = openChat(chats, chat(String(i)));
    expect(chats).toHaveLength(MAX_OPEN_CHATS);
    expect(chats[0]!.id).toBe("1");
    expect(chats.at(-1)!.id).toBe(String(MAX_OPEN_CHATS));
  });
});

describe("closeChat", () => {
  const chats = [chat("1"), chat("2"), chat("3")];

  test("closing a chat that isn't showing shows nothing else", () => {
    expect(closeChat(chats, "1", "3")).toEqual({ chats: [chat("2"), chat("3")], next: null });
  });

  test("closing the showing chat shows the tab to its right, else its left", () => {
    expect(closeChat(chats, "2", "2").next).toBe("3");
    expect(closeChat(chats, "3", "3").next).toBe("2");
    expect(closeChat([chat("1")], "1", "1").next).toBeNull();
  });

  test("an unknown chat changes nothing", () => {
    expect(closeChat(chats, "9", "1")).toEqual({ chats, next: null });
  });
});
