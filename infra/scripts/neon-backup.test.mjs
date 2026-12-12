import test from "node:test";
import assert from "node:assert/strict";
import {
  backup,
  backupExpiry,
  branchesToDelete,
  findBranchByName,
  prune,
} from "./neon-backup.mjs";

const NOW = Date.parse("2026-01-06T00:00:00Z");
const branch = (id, name, day, isDefault = false) => ({
  id,
  name,
  default: isDefault,
  expires_at: "2026-01-08T00:00:00Z",
  created_at: `2026-01-0${day}T00:00:00Z`,
});

test("keeps newest 3 pre-migrate branches", () => {
  const branches = [
    branch("b3", "pre-migrate-c", 3),
    branch("b1", "pre-migrate-a", 1),
    branch("b5", "pre-migrate-e", 5),
    branch("b2", "pre-migrate-b", 2),
    branch("b4", "pre-migrate-d", 4),
  ];
  assert.deepEqual(branchesToDelete(branches, 3, NOW).sort(), ["b1", "b2"]);
});

test("never deletes non-prefixed branches", () => {
  const branches = [
    branch("m", "main", 1, true),
    branch("d", "dev", 1),
    branch("p1", "pre-migrate-a", 2),
    branch("p2", "pre-migrate-b", 3),
  ];
  assert.deepEqual(branchesToDelete(branches, 1, NOW), ["p1"]);
});

test("never deletes the default branch even if prefixed", () => {
  const branches = [
    branch("x", "pre-migrate-x", 1, true),
    branch("p1", "pre-migrate-a", 2),
    branch("p2", "pre-migrate-b", 3),
  ];
  assert.deepEqual(branchesToDelete(branches, 1, NOW), ["p1"]);
});

test("returns [] when at or under keep", () => {
  const branches = [
    branch("p1", "pre-migrate-a", 1),
    branch("p2", "pre-migrate-b", 2),
    branch("p3", "pre-migrate-c", 3),
  ];
  assert.deepEqual(branchesToDelete(branches, 3, NOW), []);
  assert.deepEqual(branchesToDelete(branches.slice(0, 2), 3, NOW), []);
});

test("findBranchByName matches the exact name only", () => {
  const branches = [
    branch("p1", "pre-migrate-abc", 1),
    branch("p2", "pre-migrate-abcd", 2),
  ];
  assert.equal(findBranchByName(branches, "pre-migrate-abc")?.id, "p1");
  assert.equal(findBranchByName(branches, "pre-migrate-ab"), undefined);
});

test("a backup created six days after deletion expires ahead of that account's deadline", async () => {
  const createdAt = Date.now();
  const oldest = new Date(createdAt - 6 * 86400000);
  const latest = oldest.getTime() + 7 * 86400000;
  let payload;
  const client = {
    request: async (method, path, body) => {
      if (method === "POST") {
        payload = body;
        return { operations: [] };
      }
      assert.equal(method, "GET");
      return {
        branches: payload
          ? [{ id: "b", ...payload.branch, default: false }]
          : [],
      };
    },
  };
  await backup(client, "abc", async () => oldest);
  const expiry = Date.parse(payload.branch.expires_at);
  assert.ok(
    Date.parse(payload.annotation_value["account-purge-deadline"]) <= latest,
  );
  assert.ok(expiry > createdAt);
  assert.ok(expiry <= latest - 3600000);
  assert.equal(backupExpiry(latest, oldest), null);
});

test("a sweep with no deployment deletes expired and legacy backups across pages", async () => {
  const deleted = [];
  const client = {
    request: async (method, path) => {
      if (method === "DELETE") {
        deleted.push(path);
        return {};
      }
      const params = new URL(path, "https://example.com").searchParams;
      if (params.get("cursor") === "page2")
        return {
          branches: [
            {
              ...branch("expired", "pre-migrate-abc", 5),
              expires_at: new Date(NOW).toISOString(),
            },
          ],
        };
      return {
        branches: [
          { ...branch("old", "pre-migrate-legacy", 1), expires_at: undefined },
          branch("main", "pre-migrate-prod", 1, true),
        ],
        pagination: { next: "page2" },
      };
    },
  };
  await prune(client, NOW);
  assert.deepEqual(deleted.sort(), ["/branches/expired", "/branches/old"]);
});

test("flags a deleted branch recoverable beyond the account deadline", async () => {
  const client = {
    request: async (method, path) => {
      assert.equal(method, "GET");
      assert.equal(
        new URL(path, "https://neon.example").searchParams.get(
          "include_deleted",
        ),
        "true",
      );
      return {
        branches: [
          {
            ...branch("late", "pre-migrate-abc", 1),
            recovery: { recoverable_until: "2026-01-10T00:00:00Z" },
          },
        ],
      };
    },
  };
  await assert.rejects(prune(client, NOW), /remains recoverable/);
});

test("reserves the project's recovery period inside the deletion deadline", () => {
  const hour = 3_600_000;
  const deleted = new Date(NOW - 4 * 24 * hour);
  const expiry = Date.parse(backupExpiry(NOW, deleted, 24));
  assert.ok(expiry + (24 + 4) * hour <= deleted.getTime() + 7 * 24 * hour);
  assert.equal(backupExpiry(NOW, deleted, 72), null);
  assert.throws(() => backupExpiry(NOW, deleted, -1), /Invalid/);
});

test("an overdue deletion still gets a short-lived backup instead of blocking the deploy", async () => {
  const hour = 3_600_000;
  let payload;
  const made = [];
  const client = {
    async request(method, path, body) {
      if (method === "GET") return { branches: made };
      payload = body;
      made.push({
        id: "br-new",
        name: body.branch.name,
        created_at: new Date().toISOString(),
        expires_at: body.branch.expires_at,
      });
      return { operations: [] };
    },
  };
  await backup(
    client,
    "late",
    async () => new Date(Date.now() - 8 * 24 * hour),
  );
  const expiry = Date.parse(payload.branch.expires_at);
  assert.ok(expiry > Date.now());
  assert.ok(expiry <= Date.now() + 5 * hour);
});

test("a prune problem during deploy warns and does not fail the backup", async () => {
  const made = [];
  const client = {
    async request(method, path, body) {
      if (method === "GET")
        return {
          branches: [
            ...made,
            {
              id: "br-old",
              name: "pre-migrate-old",
              created_at: "2026-01-01T00:00:00Z",
              recovery: { recoverable_until: "2099-01-01T00:00:00Z" },
            },
          ],
        };
      made.push({
        id: "br-new",
        name: body.branch.name,
        created_at: new Date().toISOString(),
        expires_at: body.branch.expires_at,
      });
      return { operations: [] };
    },
  };
  await backup(client, "new", async () => null);
});
