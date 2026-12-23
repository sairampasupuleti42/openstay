import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { actions, createDashboardServer } from "./web-dashboard.mjs";

async function withDashboard(run) {
  const spawned = [];
  const server = createDashboardServer({
    npmExecPath: null,
    platform: "linux",
    spawnProcess(command, args, options) {
      const child = new EventEmitter();
      child.pid = spawned.length + 1;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => true;
      spawned.push({ command, args, options, child });
      return child;
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  try {
    await run(`http://127.0.0.1:${address.port}`, spawned);
  } finally {
    for (const entry of spawned) {
      entry.child.stdout.destroy();
      entry.child.stderr.destroy();
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

test("dashboard exposes the requested safe and deployment actions", () => {
  assert.deepEqual(
    actions.map(({ id }) => id),
    [
      "serve",
      "build",
      "tests",
      "predeploy",
      "lint",
      "deploy-hosting",
      "deploy-functions",
      "deploy-rules",
      "deploy-indexes",
    ],
  );
  assert.ok(
    actions
      .filter(({ deploy }) => deploy)
      .every(({ npmArgs }) => npmArgs[0] === "run"),
  );
});

test("dashboard streams allowlisted command output and protects production actions", async () => {
  await withDashboard(async (baseUrl, spawned) => {
    const pageResponse = await fetch(baseUrl);
    assert.equal(pageResponse.status, 200);
    const page = await pageResponse.text();
    assert.match(page, /Openstay Command Center/);
    assert.match(page, /Execution log/);

    const badOrigin = await fetch(`${baseUrl}/api/actions/build`, {
      method: "POST",
      headers: {
        Origin: "http://outside.example",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(badOrigin.status, 403);

    const unconfirmedDeploy = await fetch(
      `${baseUrl}/api/actions/deploy-hosting`,
      {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: false }),
      },
    );
    assert.equal(unconfirmedDeploy.status, 428);
    assert.equal(spawned.length, 0);

    const started = await fetch(`${baseUrl}/api/actions/build`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(started.status, 202);
    const { job } = await started.json();
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].command, "npm");
    assert.deepEqual(spawned[0].args, ["run", "build"]);

    const conflict = await fetch(`${baseUrl}/api/actions/lint`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(conflict.status, 409);

    const outputEnded = Promise.all([
      once(spawned[0].child.stdout, "end"),
      once(spawned[0].child.stderr, "end"),
    ]);
    spawned[0].child.stdout.end("build output\n");
    spawned[0].child.stderr.end("build warning\n");
    await outputEnded;
    spawned[0].child.emit("close", 0, null);

    const eventResponse = await fetch(`${baseUrl}/api/jobs/${job.id}/events`);
    const events = await eventResponse.text();
    assert.match(events, /build output/);
    assert.match(events, /build warning/);
    assert.match(events, /"status":"succeeded"/);

    const state = await fetch(`${baseUrl}/api/state`).then((response) =>
      response.json(),
    );
    assert.equal(state.activeJob, null);
    assert.equal(state.latestJob.status, "succeeded");
  });
});
