process.env.NODE_ENV = "test";
import test from "node:test";
import assert from "node:assert/strict";
import { moderateContent, checkRateLimit } from "../src/services/moderation.js";
import { initDb } from "../src/db/schema.js";
import { db } from "../src/db/client.js";
import { app } from "../src/app.js";

test("Moderation & Rate Limiting Test Suite", async (t) => {
  await initDb();

  await t.test("rejects messages shorter than 5 chars", async () => {
    const res = await moderateContent("hai");
    assert.equal(res.passed, false);
    assert.equal(res.isHardReject, true);
  });

  await t.test("rejects messages longer than 800 chars", async () => {
    const longText = "a".repeat(801);
    const res = await moderateContent(longText);
    assert.equal(res.passed, false);
    assert.equal(res.isHardReject, true);
  });

  await t.test("accepts valid and clean messages", async () => {
    const res = await moderateContent("Semangat buat ulangan harian besok teman-teman!");
    assert.equal(res.passed, true);
  });

  await t.test("flags phone numbers for anti-doxxing", async () => {
    const res = await moderateContent("Hubungi aku di 081234567890 ya guys");
    assert.equal(res.passed, false);
    assert.match(res.flagReason || "", /nomor telepon/i);
    assert.equal(res.isHardReject, false);
  });

  await t.test("flags external links", async () => {
    const res = await moderateContent("Cek link ini ya https://example.com/join");
    assert.equal(res.passed, false);
    assert.match(res.flagReason || "", /tautan eksternal/i);
  });

  await t.test("flags blacklisted vulgar words", async () => {
    const res = await moderateContent("Dasar lu orang bangsat!");
    assert.equal(res.passed, false);
    assert.match(res.flagReason || "", /kata sensitif/i);
  });

  await t.test("flags SARA slurs, leetspeak bypass, and chain spam", async () => {
    const sara = await moderateContent("NIGGA NIGGA NIGGA");
    assert.equal(sara.passed, false);
    assert.equal(sara.isHardReject, false);

    const bypass = await moderateContent("STEMBAYO k.0.n.t.0.l KABEH");
    assert.equal(bypass.passed, false);

    const spam = await moderateContent("!!KIRIM PESAN INI KE 123 GRUP KAMU!!");
    assert.equal(spam.passed, false);
  });

  await t.test("enforces persistent database rate limit per IP", async () => {
    const testIp = `10.99.88.${Math.floor(Math.random() * 200) + 1}`;
    const firstCheck = await checkRateLimit(testIp);
    assert.equal(firstCheck.allowed, true);

    const secondCheck = await checkRateLimit(testIp);
    assert.equal(secondCheck.allowed, false);
    assert.ok((secondCheck.waitSeconds || 0) > 0);
  });

  await t.test("security: rejects unauthorized admin requests", async () => {
    const resNoAuth = await app.request("/api/admin/menfess");
    assert.equal(resNoAuth.status, 401);

    const resWrongAuth = await app.request("/api/admin/menfess", {
      headers: { Authorization: "Bearer wrongpassword" },
    });
    assert.equal(resWrongAuth.status, 401);
  });

  await t.test("security: accepts valid timing-safe admin authorization", async () => {
    process.env.ADMIN_PASSWORD = "testpassword123";
    const resValid = await app.request("/api/admin/menfess", {
      headers: { Authorization: "Bearer testpassword123" },
    });
    assert.equal(resValid.status, 200);
  });

  await t.test("queues songfess when song_query is provided", async () => {
    const randomIp = `192.168.77.${Math.floor(Math.random() * 200) + 1}`;
    const res = await app.request("/api/menfess", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": randomIp,
      },
      body: JSON.stringify({
        content: "Halo ini pesan songfess untuk crush di kelas sebelah",
        song_query: "Nadin Amizah - Rayuan Perempuan Gila",
      }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.status, "queued");
    assert.equal(data.song_query, "Nadin Amizah - Rayuan Perempuan Gila");

    // Clean up test record immediately so worker doesn't pick it up
    if (data.id) {
      await db.execute({ sql: "DELETE FROM menfess WHERE id = ?", args: [data.id] });
    }
  });

  await t.test("holds clean submission in flagged quarantine when REQUIRE_ADMIN_APPROVAL=true", async () => {
    const orig = process.env.REQUIRE_ADMIN_APPROVAL;
    process.env.REQUIRE_ADMIN_APPROVAL = "true";
    const randomIp = `192.168.78.${Math.floor(Math.random() * 200) + 1}`;
    try {
      const res = await app.request("/api/menfess", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": randomIp,
        },
        body: JSON.stringify({
          content: "Semangat ujian besok teman-teman kelas 12!",
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.status, "flagged");
      assert.match(data.flagReason || "", /persetujuan admin/i);
      if (data.id) {
        await db.execute({ sql: "DELETE FROM menfess WHERE id = ?", args: [data.id] });
      }
    } finally {
      if (orig === undefined) delete process.env.REQUIRE_ADMIN_APPROVAL;
      else process.env.REQUIRE_ADMIN_APPROVAL = orig;
    }
  });
});
