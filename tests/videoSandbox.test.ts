import test from "node:test";
import assert from "node:assert/strict";
import { Sandbox } from "@vercel/sandbox";
import { startBatch } from "../lib/videoSandbox";

test("Launch only for waiting uploads, without exposing secrets to npm", async (t) => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid",
    SUPABASE_SECRET_KEY: "test",
    DRIVE_CLIENT_ID: "client",
    DRIVE_CLIENT_SECRET: "secret",
    DRIVE_KEY: "key",
    CRON_SECRET: "private",
  });
  const replies: unknown[] = [
    [{ id: "busy" }],
    [],
    [],
    [],
    [{ id: "queued" }],
    false,
    [],
    [{ id: "queued" }],
    true,
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(replies.shift()),
  );
  const commands: {
    cmd: string;
    env?: Record<string, string>;
    detached?: boolean;
  }[] = [];
  const launch = t.mock.method(Sandbox, "create", async (options: any) => {
    assert.equal(options.persistent, false);
    assert.ok(options.timeout <= 45 * 60000);
    return {
      writeFiles: async () => {},
      runCommand: async (command: any) => {
        commands.push(command);
        return { exitCode: 0 };
      },
    };
  });
  const load = async () => Buffer.from("worker");
  for (let i = 0; i < 3; i++) await startBatch(load);
  assert.equal(launch.mock.callCount(), 0);
  await startBatch(load);
  assert.equal(launch.mock.callCount(), 1);
  assert.equal(replies.length, 0);
  assert.deepEqual(
    commands.map((c) => c.cmd),
    ["npm", "node"],
  );
  assert.equal(commands[0].env, undefined);
  assert.equal(commands[1].env?.CRON_SECRET, undefined);
  assert.equal(commands[1].env?.DRIVE_KEY, "key");
  assert.equal(commands[1].detached, true);
});
