const API_BASE = "https://console.neon.tech/api/v2";
const PREFIX = "pre-migrate-";
const KEEP = 3;
const OPERATION_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;

const HOUR = 3_600_000;
const DEADLINE_KEY = "account-purge-deadline";
const SWEEP_MARGIN = 4 * HOUR;

// Allow the hourly independent sweep several attempts before day seven.
// When a deletion is already past its window, return null so the caller can
// warn and still take the backup; blocking the deploy would also block the fix.
export function backupExpiry(now, oldestDeletion, recoveryHours = 0) {
  if (!Number.isFinite(recoveryHours) || recoveryHours < 0)
    throw new Error("Invalid Neon recovery window");
  const anchor = Math.min(now, oldestDeletion?.getTime() ?? now);
  const expires = anchor + 7 * 24 * HOUR - SWEEP_MARGIN - recoveryHours * HOUR;
  if (expires <= now) return null;
  return new Date(expires).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function branchesToDelete(branches, keep, now) {
  let retained = 0;
  return branches
    .filter((b) => !b.default && !b.primary && b.name.startsWith(PREFIX))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .filter((b) => {
      // Legacy branches have no verified deadline. Retire them on first sweep.
      if (!(Date.parse(b.expires_at) > now)) return true;
      return ++retained > keep;
    })
    .map((b) => b.id);
}

/** The branch with exactly this name, or undefined. */
export function findBranchByName(branches, name) {
  return branches.find((b) => b.name === name);
}

function createClient(apiKey, projectId) {
  const base = `${API_BASE}/projects/${encodeURIComponent(projectId)}`;
  // Errors carry method, path and status only; never headers or the key.
  async function request(method, path, body) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw new Error(`Neon API ${method} ${path} failed: HTTP ${res.status}`);
    }
    return res.status === 204 ? {} : res.json();
  }
  return { request };
}

async function waitForOperations(client, operations) {
  const deadline = Date.now() + OPERATION_TIMEOUT_MS;
  for (const op of operations ?? []) {
    let status = op.status;
    while (status !== "finished" && status !== "skipped") {
      if (status === "error" || status === "failed" || status === "cancelled") {
        throw new Error(`Neon operation ${op.id} ${status}`);
      }
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for Neon operation ${op.id}`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      const res = await client.request("GET", `/operations/${op.id}`);
      status = res.operation.status;
    }
  }
}

async function listBackups(client) {
  const branches = [];
  let cursor;
  do {
    const params = new URLSearchParams({
      search: PREFIX,
      include_deleted: "true",
    });
    if (cursor) params.set("cursor", cursor);
    const page = await client.request("GET", `/branches?${params}`);
    for (const branch of page.branches) {
      branches.push({
        ...branch,
        purgeDeadline: page.annotations?.[branch.id]?.value?.[DEADLINE_KEY],
      });
    }
    cursor = page.pagination?.next;
  } while (cursor);
  return branches;
}

// strict: throw on failures (the --prune workflow). Otherwise warn, so a
// cleanup problem never blocks a deploy.
export async function prune(client, now = Date.now(), strict = true) {
  const listed = await listBackups(client);
  const branches = listed.filter((b) => !b.recovery);
  const ids = new Set(branchesToDelete(branches, KEEP, now));
  // Branch Recovery is optional. An extended recovery window needs action
  // from the Neon project owner; the public DELETE endpoint cannot shorten it.
  const failures = listed
    .filter(
      (b) =>
        b.name.startsWith(PREFIX) &&
        b.recovery &&
        !(
          Date.parse(b.recovery.recoverable_until) <=
          Date.parse(b.purgeDeadline)
        ),
    )
    .map(
      (b) =>
        `Neon backup ${b.id} remains recoverable until ${b.recovery.recoverable_until}; check Branch Recovery`,
    );
  for (const id of ids) {
    try {
      const deleted = await client.request(
        "DELETE",
        `/branches/${encodeURIComponent(id)}`,
      );
      await waitForOperations(client, deleted.operations);
      console.log(`Deleted old Neon branch ${id}`);
    } catch (err) {
      failures.push(err.message);
    }
  }
  if (failures.length) {
    if (strict) throw new Error(failures.join("\n"));
    for (const f of failures) console.warn(`::warning::${f}`);
  }
  return branches.filter((b) => !ids.has(b.id));
}

async function oldestDeletion(databaseUrl) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    // A fresh database may be awaiting its very first migration.
    const [schema] = await sql`select to_regclass('public.users') as users`;
    if (!schema.users) return null;
    const [row] =
      await sql`select min(deleted_at) as oldest from users where status = 'deleted'`;
    return row.oldest;
  } finally {
    await sql.end();
  }
}

export async function backup(
  client,
  sha,
  readOldestDeletion,
  recoveryHours = 0,
) {
  const name = `${PREFIX}${sha}`;
  const existing = await prune(client, Date.now(), false);
  if (findBranchByName(existing, name)) {
    console.log(`Neon backup branch ${name} already exists, reusing`);
    return;
  }
  const checkedAt = Date.now();
  const oldest = await readOldestDeletion();
  let purgeAfter = backupExpiry(checkedAt, oldest, recoveryHours);
  if (!purgeAfter) {
    console.warn(
      "::warning::An account deletion is past its purge window; purge overdue accounts. Taking the backup with a short expiry.",
    );
    purgeAfter = new Date(checkedAt + SWEEP_MARGIN)
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
  }
  const created = await client.request("POST", "/branches", {
    branch: { name, expires_at: purgeAfter },
    annotation_value: {
      [DEADLINE_KEY]: new Date(
        Date.parse(purgeAfter) + recoveryHours * HOUR + SWEEP_MARGIN,
      ).toISOString(),
    },
  });
  await waitForOperations(client, created.operations);
  console.log(`Created Neon branch ${name}, cleanup due ${purgeAfter}`);
  const retained = await prune(client, Date.now(), false);
  if (!findBranchByName(retained, name))
    throw new Error("Migration backup was not retained");
}

if (import.meta.main) {
  const sha = process.argv[2];
  const apiKey = process.env.NEON_API_KEY;
  const projectId = process.env.NEON_PROJECT_ID;
  const databaseUrl = process.env.DATABASE_URL;
  if (!sha || !apiKey || !projectId || (sha !== "--prune" && !databaseUrl)) {
    console.error(
      "Usage: NEON_API_KEY=... NEON_PROJECT_ID=... node neon-backup.mjs --prune | DATABASE_URL=... node neon-backup.mjs <sha>",
    );
    process.exit(2);
  }
  try {
    const client = createClient(apiKey, projectId);
    const recoveryHours = Number(process.env.NEON_BRANCH_RECOVERY_HOURS || 0);
    if (sha === "--prune") await prune(client);
    else
      await backup(
        client,
        sha,
        () => oldestDeletion(databaseUrl),
        recoveryHours,
      );
  } catch (err) {
    console.error(err instanceof Error ? err.message : "Neon backup failed");
    process.exit(1);
  }
}
