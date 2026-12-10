import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createCaregiverStore } = require("./caregiver-store");

function createAlert(id, createdAt) {
  return {
    id,
    createdAt,
    profileName: "Alice",
    message: "Besoin aide",
    lastUnreadMessage: "",
  };
}

function createMessage(id, createdAt, overrides = {}) {
  return {
    id,
    channel: "public-channel",
    createdAt,
    senderRole: "user",
    senderName: "Alice",
    message: "Bonjour",
    messageType: "text",
    ...overrides,
  };
}

describe("caregiver persistent store", () => {
  it("falls back to in-memory alert history when Supabase is not configured", async () => {
    const store = createCaregiverStore({
      alertHistoryLimit: 2,
      request: async () => ({ ok: false, notConfigured: true }),
    });

    await store.saveCaregiverAlert(
      "room-a",
      "public-channel",
      createAlert("old", "2026-01-01T09:00:00.000Z")
    );
    await store.saveCaregiverAlert(
      "room-a",
      "public-channel",
      createAlert("new", "2026-01-01T10:00:00.000Z")
    );

    const alerts = await store.getCaregiverAlertHistory(
      "room-a",
      Date.parse("2026-01-01T08:00:00.000Z"),
      10
    );

    expect(alerts.map((alert) => alert.id)).toEqual(["old", "new"]);
  });

  it("persists alerts through Supabase REST", async () => {
    const calls = [];
    const store = createCaregiverStore({
      request: async (method, pathName, body, headers) => {
        calls.push({ method, pathName, body, headers });
        return { ok: true, data: null };
      },
    });

    await store.saveCaregiverAlert(
      "room-a",
      "public-channel",
      createAlert("alert-1", "2026-01-01T09:00:00.000Z")
    );

    expect(calls[0]).toMatchObject({
      method: "POST",
      pathName: "caregiver_alerts?on_conflict=id",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    });
    expect(calls[0].body[0]).toMatchObject({
      id: "alert-1",
      room_key: "room-a",
      channel: "public-channel",
      profile_name: "Alice",
    });
  });

  it("never sends person-caregiver messages to the database", async () => {
    const calls = [];
    const store = createCaregiverStore({
      messageRetentionMs: 0,
      request: async (method, pathName) => {
        calls.push({ method, pathName });
        return { ok: true, data: [] };
      },
    });

    await store.saveCaregiverMessage(
      "room-a",
      createMessage("message-1", "2026-01-01T10:00:00.000Z")
    );
    await store.getCaregiverMessages("room-a");
    await store.markCaregiverMessagesDelivered("room-a", "caregiver", ["message-1"]);
    await store.markCaregiverMessagesRead("room-a", "caregiver", ["message-1"]);

    expect(calls).toEqual([]);
  });

  it("forgets messages older than the retention period", async () => {
    const store = createCaregiverStore({
      messageRetentionMs: 24 * 60 * 60 * 1000,
    });
    const now = Date.now();

    await store.saveCaregiverMessage(
      "room-a",
      createMessage("old", new Date(now - 25 * 60 * 60 * 1000).toISOString())
    );
    await store.saveCaregiverMessage(
      "room-a",
      createMessage("recent", new Date(now - 60 * 1000).toISOString())
    );

    const messages = await store.getCaregiverMessages("room-a");

    expect(messages.map((message) => message.id)).toEqual(["recent"]);
  });

  it("keeps only the most recent messages", async () => {
    const store = createCaregiverStore({
      messageHistoryLimit: 2,
      messageRetentionMs: 0,
    });

    for (const id of ["memory-1", "memory-2", "memory-3"]) {
      await store.saveCaregiverMessage(
        "room-a",
        createMessage(id, `2026-01-01T1${id.slice(-1)}:00:00.000Z`)
      );
    }

    const messages = await store.getCaregiverMessages("room-a");

    expect(messages.map((message) => message.id)).toEqual(["memory-2", "memory-3"]);
  });

  it("marks in-memory messages as delivered and read", async () => {
    const store = createCaregiverStore({
      messageRetentionMs: 0,
      request: async () => ({ ok: false, notConfigured: true }),
    });

    await store.saveCaregiverMessage(
      "room-a",
      createMessage("message-1", "2026-01-01T10:00:00.000Z")
    );

    const delivered = await store.markCaregiverMessagesDelivered(
      "room-a",
      "caregiver",
      ["message-1"]
    );
    expect(delivered.messageIds).toEqual(["message-1"]);

    const read = await store.markCaregiverMessagesRead(
      "room-a",
      "caregiver",
      ["message-1"]
    );
    expect(read.messageIds).toEqual(["message-1"]);

    const messages = await store.getCaregiverMessages("room-a");
    expect(messages[0]).toMatchObject({
      id: "message-1",
      deliveredTo: 1,
    });
    expect(messages[0].deliveredAt).not.toBe("");
    expect(messages[0].readByCaregiverAt).not.toBe("");
  });
});

 describe('alert archive date range', () => {
  it('filters by private room and both date bounds with deterministic pagination', async () => {
    let requested;
    const store = createCaregiverStore({request:async(method,path)=>{requested=path;return {ok:true,data:[{id:'one',created_at:'2026-01-01T10:00:00Z',profile_name:'Alice'}]};}});
    const rows=await store.getCaregiverAlertRange('room:key:secret','2026-01-01T00:00:00.000Z','2026-02-01T00:00:00.000Z',500);
    const params=new URLSearchParams(requested.split('?')[1]);
    expect(params.get('room_key')).toBe('eq.room:key:secret');
    expect(params.getAll('created_at')).toEqual(['gte.2026-01-01T00:00:00.000Z','lt.2026-02-01T00:00:00.000Z']);
    expect(params.get('order')).toBe('created_at.asc,id.asc');expect(params.get('offset')).toBe('500');expect(rows).toHaveLength(1);
  });
  it('does not substitute the delivery cache when the archive is unavailable',async()=>{
    for(const response of [{notConfigured:true},{ok:false,statusCode:500}]){
      const store=createCaregiverStore({request:async()=>response});
      await expect(store.getCaregiverAlertRange('room','2026-01-01T00:00:00.000Z','2026-02-01T00:00:00.000Z')).rejects.toThrow();
    }
  });
 });
