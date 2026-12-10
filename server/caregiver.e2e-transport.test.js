// Step "savoir lire" of the end-to-end encryption plan
// (docs/plan-partie-b-chiffrement-europe.md): the server accepts an access
// proof instead of the raw key, and relays sealed values without reading them.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const express = require("express");
const {
  buildCaregiverRoomKey,
  parseCaregiverAccess,
  sanitizeSealedOrText,
} = require("./caregiver/access");
const { registerCaregiverRoutes } = require("./caregiver/routes");

const ACCESS_KEY = "caregiverAccessKey1234567890";
const SEALED = "mvc1:AXl0ZXN0Y2lwaGVydGV4dA+/=";

function proofFor(channel, accessKey) {
  return createHash("sha256").update(`${channel}.${accessKey}`).digest("base64url");
}

function request({ query = {}, body = {}, headers = {} } = {}) {
  return {
    query,
    body,
    get(name) {
      return headers[String(name).toLowerCase()] || "";
    },
  };
}

let counter = 0;
function uniqueChannel() {
  counter += 1;
  return `e2echannel${Date.now().toString(36)}${counter}`;
}

async function withServer(callback) {
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  registerCaregiverRoutes(app);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("access proof", () => {
  it("lands in the same room as the raw key", () => {
    const channel = "channel_12345";
    const fromKey = parseCaregiverAccess(request({ body: { channel, accessKey: ACCESS_KEY } }));
    const fromProof = parseCaregiverAccess(
      request({ body: { channel, accessProof: proofFor(channel, ACCESS_KEY) } })
    );

    expect(fromProof.invalidAccessKey).toBe(false);
    expect(fromProof.roomKey).toBe(fromKey.roomKey);
    expect(fromProof.roomKey).toBe(buildCaregiverRoomKey(channel, ACCESS_KEY));
    expect(fromProof.accessKey).toBe("");
  });

  it("is read from the query string and the dedicated header", () => {
    const channel = "channel_12345";
    const proof = proofFor(channel, ACCESS_KEY);
    const expected = buildCaregiverRoomKey(channel, ACCESS_KEY);

    expect(parseCaregiverAccess(request({ query: { channel, proof } })).roomKey).toBe(expected);
    expect(
      parseCaregiverAccess(request({ query: { channel }, headers: { "x-caregiver-proof": proof } }))
        .roomKey
    ).toBe(expected);
  });

  it("rejects a malformed proof instead of falling back to the public channel", () => {
    const access = parseCaregiverAccess(
      request({ body: { channel: "channel_12345", accessProof: "too-short" } })
    );
    expect(access.invalidAccessKey).toBe(true);
  });

  it("lets a raw key win when an app sends both", () => {
    const channel = "channel_12345";
    const access = parseCaregiverAccess(
      request({ body: { channel, accessKey: ACCESS_KEY, accessProof: proofFor(channel, "other-key-0000000000000") } })
    );
    expect(access.roomKey).toBe(buildCaregiverRoomKey(channel, ACCESS_KEY));
  });
});

describe("sealed values", () => {
  it("are kept byte for byte, plain text is still cleaned", () => {
    expect(sanitizeSealedOrText(` ${SEALED} `, 10, 100)).toBe(SEALED);
    expect(sanitizeSealedOrText("  Bonjour   toi  ", 80, 100)).toBe("Bonjour toi");
  });

  it("are dropped when too long or not base64", () => {
    expect(sanitizeSealedOrText(SEALED, 80, 10)).toBe("");
    expect(sanitizeSealedOrText("mvc1:pas du base64 !", 80, 100)).toBe("");
  });

  it("go through the message route untouched, with a proof", async () => {
    await withServer(async (baseUrl) => {
      const channel = uniqueChannel();
      const response = await fetch(`${baseUrl}/api/caregiver-messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          accessProof: proofFor(channel, ACCESS_KEY),
          senderRole: "caregiver",
          senderName: SEALED,
          message: SEALED,
        }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.message.message).toBe(SEALED);
      expect(body.message.senderName).toBe(SEALED);
    });
  });

  it("go through the alert route untouched", async () => {
    await withServer(async (baseUrl) => {
      const channel = uniqueChannel();
      const response = await fetch(`${baseUrl}/api/caregiver-alert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          accessProof: proofFor(channel, ACCESS_KEY),
          profileName: SEALED,
          message: SEALED,
        }),
      });

      expect(response.status).toBe(200);
      expect((await response.json()).success).toBe(true);
    });
  });
});

describe("encrypted writing switch (step « écrire chiffré »)", () => {
  async function withSwitch(value, callback) {
    const previous = process.env.CAREGIVER_SEALED_WRITES;
    if (value === undefined) delete process.env.CAREGIVER_SEALED_WRITES;
    else process.env.CAREGIVER_SEALED_WRITES = value;
    try {
      return await callback();
    } finally {
      if (previous === undefined) delete process.env.CAREGIVER_SEALED_WRITES;
      else process.env.CAREGIVER_SEALED_WRITES = previous;
    }
  }

  it("is off by default, so apps keep writing plain text", async () => {
    await withSwitch(undefined, () =>
      withServer(async (baseUrl) => {
        const response = await fetch(`${baseUrl}/api/caregiver-crypto`);
        expect(await response.json()).toEqual({ accessProof: true, sealedWrites: false });
      })
    );
  });

  it("is told to the apps once turned on, also in message and alarm replies", async () => {
    await withSwitch("1", () =>
      withServer(async (baseUrl) => {
        const settings = await (await fetch(`${baseUrl}/api/caregiver-crypto`)).json();
        expect(settings.sealedWrites).toBe(true);

        const channel = uniqueChannel();
        const accessProof = proofFor(channel, ACCESS_KEY);
        const message = await fetch(`${baseUrl}/api/caregiver-messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel, accessProof, senderRole: "user", senderName: SEALED, message: SEALED }),
        });
        expect((await message.json()).sealedWrites).toBe(true);

        const latest = await fetch(
          `${baseUrl}/api/caregiver-alert/latest?channel=${channel}&proof=${accessProof}`
        );
        expect((await latest.json()).sealedWrites).toBe(true);
      })
    );
  });
});
