import { afterEach, describe, expect, test, vi } from "vitest";
import { canShareFile, shareFile } from "@/lib/video/outputs/share";

const blob = new Blob(["GIF89a"], { type: "image/gif" });

interface FakeNavigator {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
}

function stubNavigator(nav: FakeNavigator): void {
  vi.stubGlobal("navigator", nav);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("canShareFile", () => {
  test("true when the browser says it can share the file", () => {
    const seen: ShareData[] = [];
    stubNavigator({
      canShare: (data) => {
        seen.push(data);
        return true;
      },
    });
    expect(canShareFile(blob, "clip-zimonza.gif")).toBe(true);
    const file = seen[0].files?.[0];
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe("clip-zimonza.gif");
    expect(file?.type).toBe("image/gif");
  });

  test("false when the browser says it can't", () => {
    stubNavigator({ canShare: () => false });
    expect(canShareFile(blob, "a.gif")).toBe(false);
  });

  test("false without canShare (share alone can't take files everywhere)", () => {
    stubNavigator({ share: async () => {} });
    expect(canShareFile(blob, "a.gif")).toBe(false);
  });

  test("false when canShare throws", () => {
    stubNavigator({
      canShare: () => {
        throw new TypeError("bad data");
      },
    });
    expect(canShareFile(blob, "a.gif")).toBe(false);
  });

  test("false without a navigator", () => {
    vi.stubGlobal("navigator", undefined);
    expect(canShareFile(blob, "a.gif")).toBe(false);
  });
});

describe("shareFile", () => {
  test("shares the file with its name, type and the title", async () => {
    const shared: ShareData[] = [];
    stubNavigator({
      share: async (data) => {
        shared.push(data);
      },
    });
    expect(await shareFile(blob, "clip-zimonza.gif", "My GIF")).toBe("shared");
    expect(shared).toHaveLength(1);
    expect(shared[0].title).toBe("My GIF");
    const file = shared[0].files?.[0];
    expect(file?.name).toBe("clip-zimonza.gif");
    expect(file?.type).toBe("image/gif");
    expect(await file?.text()).toBe("GIF89a");
  });

  test("no title: shares only the file", async () => {
    const shared: ShareData[] = [];
    stubNavigator({
      share: async (data) => {
        shared.push(data);
      },
    });
    await shareFile(blob, "a.gif");
    expect(Object.keys(shared[0])).toEqual(["files"]);
  });

  test("closing the share sheet (AbortError) means cancelled", async () => {
    stubNavigator({
      share: async () => {
        throw new DOMException("Share canceled", "AbortError");
      },
    });
    expect(await shareFile(blob, "a.gif")).toBe("cancelled");
  });

  test("other errors are rethrown", async () => {
    const denied = new DOMException("Not allowed", "NotAllowedError");
    stubNavigator({
      share: async () => {
        throw denied;
      },
    });
    await expect(shareFile(blob, "a.gif")).rejects.toBe(denied);
  });

  test("rejects when the browser can't share at all", async () => {
    stubNavigator({});
    await expect(shareFile(blob, "a.gif")).rejects.toThrow("Sharing isn't available in this browser.");
  });
});
