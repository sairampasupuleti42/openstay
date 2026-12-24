import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { actions, createDashboardServer } from "./web-dashboard.mjs";

async function withDashboard(run, { platform = "linux" } = {}) {
  const spawned = [];
  const processSignals = [];
  const server = createDashboardServer({
    npmExecPath: null,
    platform,
    killProcess(pid, signal) {
      processSignals.push({ pid, signal });
      return true;
    },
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
    await run(`http://127.0.0.1:${address.port}`, spawned, processSignals);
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

test("dashboard reports recent build and deployment history", async () => {
  await withDashboard(
    async (baseUrl, spawned) => {
      const initialState = await fetch(`${baseUrl}/api/state`).then((response) =>
        response.json(),
      );
      assert.deepEqual(initialState.history, { builds: [], deployments: [] });

      async function completeAction(actionId, body = {}) {
        const response = await fetch(`${baseUrl}/api/actions/${actionId}`, {
          method: "POST",
          headers: { Origin: baseUrl, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 202);
        const { job } = await response.json();
        const child = spawned.at(-1).child;
        const outputEnded = Promise.all([
          once(child.stdout, "end"),
          once(child.stderr, "end"),
        ]);
        child.stdout.end();
        child.stderr.end();
        await outputEnded;
        child.emit("close", 0, null);
        return job;
      }

      await completeAction("build");
      await completeAction("deploy-hosting", { confirmed: true });

      const state = await fetch(`${baseUrl}/api/state`).then((response) =>
        response.json(),
      );
      assert.deepEqual(
        state.history.builds.map(({ label, status }) => ({ label, status })),
        [{ label: "Build", status: "succeeded" }],
      );
      assert.deepEqual(
        state.history.deployments.map(({ label, status }) => ({
          label,
          status,
        })),
        [{ label: "Deploy Hosting", status: "succeeded" }],
      );
    },
  );
});

test("dashboard aborts Windows process trees with an npm fallback", async () => {
  await withDashboard(
    async (baseUrl, spawned) => {
      const started = await fetch(`${baseUrl}/api/actions/build`, {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(started.status, 202);
      const { job } = await started.json();
      assert.equal(spawned[0].command, "npm.cmd");

      const aborted = await fetch(`${baseUrl}/api/jobs/${job.id}/abort`, {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
      });
      assert.equal(aborted.status, 202);
      assert.equal(spawned[1].command, "taskkill.exe");
      assert.deepEqual(spawned[1].args, ["/PID", "1", "/T", "/F"]);

      spawned[1].child.emit("close", 1, null);
      const outputEnded = Promise.all([
        once(spawned[0].child.stdout, "end"),
        once(spawned[0].child.stderr, "end"),
      ]);
      spawned[0].child.stdout.end();
      spawned[0].child.stderr.end();
      await outputEnded;
      spawned[0].child.emit("close", null, "SIGTERM");

      const events = await fetch(`${baseUrl}/api/jobs/${job.id}/events`).then(
        (response) => response.text(),
      );
      assert.match(events, /Could not stop the process tree/);
      assert.match(events, /"status":"aborted"/);
    },
    { platform: "win32" },
  );
});

test("dashboard streams and aborts commands, reports metrics, and protects deployments", async () => {
  await withDashboard(async (baseUrl, spawned, processSignals) => {
    const pageResponse = await fetch(baseUrl);
    assert.equal(pageResponse.status, 200);
    const page = await pageResponse.text();
    assert.match(page, /<title>Openstay \| Release Command Center<\/title>/);
    assert.match(page, /Release command center/);
    assert.match(page, /<div class="brand">/);
    assert.doesNotMatch(page, /<a class="brand"[^>]*>/);
    assert.match(page, /id="refresh-dashboard"/);
    assert.match(page, /material-symbol" aria-hidden="true">\s*refresh/);
    assert.match(page, /refreshButton\.addEventListener\("click", refreshMetrics\)/);
    const metricsHeading = page.match(
      /<div class="metrics-heading">([\s\S]*?)<\/div>\s*<div class="metric-grid">/,
    )?.[1];
    assert.ok(metricsHeading);
    assert.match(metricsHeading, /id="refresh-dashboard"/);
    assert.match(page, /Laughing Adventure/);
    assert.match(page, /class="workspace-chip"/);
    assert.match(page, /id="metric-test-files"/);
    assert.match(page, /id="metric-tests-passed"/);
    assert.match(page, /Workspace test files/);
    assert.match(page, /Latest Angular test run/);
    assert.match(page, /id="metric-rule-blocks"/);
    assert.match(page, /id="metric-indexes"/);
    assert.match(page, /id="metric-functions"/);
    for (const removedCard of [
      "Commands this session",
      "Command Center CPU",
      "Command Center memory",
      "Application latency",
      "Application status",
    ]) {
      assert.doesNotMatch(page, new RegExp(removedCard, "i"));
    }
    assert.match(page, /id="build-history"/);
    assert.match(page, /id="deployment-history"/);
    assert.match(page, /id="abort-action"/);
    assert.match(page, /id="deployment-tooltip"/);
    assert.match(page, /Production deployments/);
    assert.match(page, /Material\+Symbols\+Outlined/);
    assert.match(
      page,
      /<span class="material-symbol" aria-hidden="true"\s*>\s*build\s*<\/span\s*>/,
    );
    assert.match(
      page,
      /<span class="material-symbol" aria-hidden="true"\s*>\s*cloud_upload\s*<\/span\s*>/,
    );
    assert.match(page, /Follow output/);
    assert.match(page, /Standard error/);
    assert.match(page, /\.terminal-empty\[hidden\]/);
    assert.match(page, /font:\s*15px\/1\.5 Roboto/);
    assert.match(page, /logo-primary-COQDrkLb\.png/);
    const contentSecurityPolicy = pageResponse.headers.get(
      "content-security-policy",
    );
    assert.match(contentSecurityPolicy, /fonts\.googleapis\.com/);
    assert.match(contentSecurityPolicy, /fonts\.gstatic\.com/);

    const initialState = await fetch(`${baseUrl}/api/state`).then((response) =>
      response.json(),
    );
    assert.ok(initialState.metrics.testFiles > 0);
    assert.ok(initialState.metrics.firestoreRuleBlocks > 0);
    assert.ok(initialState.metrics.firestoreIndexes > 0);
    assert.ok(initialState.metrics.cloudFunctions > 0);
    assert.deepEqual(initialState.history, { builds: [], deployments: [] });
    assert.equal(initialState.metrics.commandRuns, 0);
    assert.equal(initialState.metrics.latestTestRun, null);

    const logoResponse = await fetch(`${baseUrl}/logo-primary-COQDrkLb.png`);
    assert.equal(logoResponse.headers.get("content-type"), "image/png");
    assert.ok((await logoResponse.arrayBuffer()).byteLength > 0);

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
    assert.equal(state.metrics.commandRuns, 1);

    const completedAbort = await fetch(`${baseUrl}/api/jobs/${job.id}/abort`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
    });
    assert.equal(completedAbort.status, 409);

    const testRun = await fetch(`${baseUrl}/api/actions/tests`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(testRun.status, 202);
    assert.equal(spawned.length, 2);

    const testOutputEnded = Promise.all([
      once(spawned[1].child.stdout, "end"),
      once(spawned[1].child.stderr, "end"),
    ]);
    spawned[1].child.stdout.end(
      "Test Files 59 passed (59)\nTests 381 passed (381)\n",
    );
    spawned[1].child.stderr.end();
    await testOutputEnded;
    spawned[1].child.emit("close", 0, null);

    const afterTestRun = await fetch(`${baseUrl}/api/state`).then((response) =>
      response.json(),
    );
    assert.equal(afterTestRun.metrics.commandRuns, 2);
    assert.deepEqual(afterTestRun.metrics.latestTestRun, {
      status: "succeeded",
      passed: 381,
      failed: 0,
      skipped: 0,
      total: 381,
      completedAt: afterTestRun.latestJob.completedAt,
    });
    assert.match(page, /passed · .*failed · .*total/);

    const failedTestRun = await fetch(`${baseUrl}/api/actions/tests`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(failedTestRun.status, 202);
    assert.equal(spawned.length, 3);

    const failedOutputEnded = Promise.all([
      once(spawned[2].child.stdout, "end"),
      once(spawned[2].child.stderr, "end"),
    ]);
    spawned[2].child.stdout.end("Tests 1 failed | 1 passed (2)\n");
    spawned[2].child.stderr.end();
    await failedOutputEnded;
    spawned[2].child.emit("close", 1, null);

    const afterFailedTestRun = await fetch(`${baseUrl}/api/state`).then(
      (response) => response.json(),
    );
    assert.equal(afterFailedTestRun.metrics.commandRuns, 3);
    assert.deepEqual(afterFailedTestRun.metrics.latestTestRun, {
      status: "failed",
      passed: 1,
      failed: 1,
      skipped: 0,
      total: 2,
      completedAt: afterFailedTestRun.latestJob.completedAt,
    });

    const abortableCommand = await fetch(`${baseUrl}/api/actions/build`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(abortableCommand.status, 202);
    assert.equal(spawned.length, 4);
    const { job: abortableJob } = await abortableCommand.json();

    const abortResponse = await fetch(
      `${baseUrl}/api/jobs/${abortableJob.id}/abort`,
      {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
      },
    );
    assert.equal(abortResponse.status, 202);
    const { job: abortingJob } = await abortResponse.json();
    assert.equal(abortingJob.abortRequested, true);
    assert.deepEqual(processSignals, [{ pid: -4, signal: "SIGTERM" }]);

    const duplicateAbort = await fetch(
      `${baseUrl}/api/jobs/${abortableJob.id}/abort`,
      {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
      },
    );
    assert.equal(duplicateAbort.status, 202);
    assert.equal(processSignals.length, 1);

    const abortedOutputEnded = Promise.all([
      once(spawned[3].child.stdout, "end"),
      once(spawned[3].child.stderr, "end"),
    ]);
    spawned[3].child.stdout.end();
    spawned[3].child.stderr.end();
    await abortedOutputEnded;
    spawned[3].child.emit("close", null, "SIGTERM");

    const afterAbort = await fetch(`${baseUrl}/api/state`).then((response) =>
      response.json(),
    );
    assert.equal(afterAbort.activeJob, null);
    assert.equal(afterAbort.latestJob.status, "aborted");
    assert.equal(afterAbort.latestJob.abortRequested, true);
    assert.equal(afterAbort.metrics.commandRuns, 4);

    const abortedEvents = await fetch(
      `${baseUrl}/api/jobs/${abortableJob.id}/events`,
    ).then((response) => response.text());
    assert.match(abortedEvents, /Abort requested for build/);
    assert.match(abortedEvents, /"status":"aborted"/);
  });
});
