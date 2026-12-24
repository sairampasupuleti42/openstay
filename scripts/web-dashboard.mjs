import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = "127.0.0.1";
const maxEvents = 1500;
const maxLogLineLength = 4000;
const maxRequestBodyLength = 1024;

export const actions = Object.freeze([
  Object.freeze({
    id: "serve",
    label: "Serve app",
    description: "Start the Angular app on localhost:4200.",
    npmArgs: ["run", "start"],
  }),
  Object.freeze({
    id: "build",
    label: "Build",
    description: "Build the Angular app.",
    npmArgs: ["run", "build"],
  }),
  Object.freeze({
    id: "tests",
    label: "Tests",
    description: "Run Angular unit tests once.",
    npmArgs: ["test", "--", "--watch=false"],
  }),
  Object.freeze({
    id: "predeploy",
    label: "Predeploy checks",
    description: "Run lint, config tests, Functions build, and app build.",
    npmArgs: ["run", "predeploy"],
  }),
  Object.freeze({
    id: "lint",
    label: "Lint / typecheck",
    description: "Run the repository TypeScript checks.",
    npmArgs: ["run", "lint"],
  }),
  Object.freeze({
    id: "deploy-hosting",
    label: "Deploy Hosting",
    description: "Deploy Hosting to the open-stay project.",
    npmArgs: ["run", "deploy:hosting"],
    deploy: true,
  }),
  Object.freeze({
    id: "deploy-functions",
    label: "Deploy Functions",
    description: "Deploy Functions to the open-stay project.",
    npmArgs: ["run", "deploy:functions"],
    deploy: true,
  }),
  Object.freeze({
    id: "deploy-rules",
    label: "Deploy Firestore rules",
    description: "Deploy Firestore security rules to the open-stay project.",
    npmArgs: ["run", "deploy:rules"],
    deploy: true,
  }),
  Object.freeze({
    id: "deploy-indexes",
    label: "Deploy Firestore indexes",
    description: "Deploy Firestore indexes to the open-stay project.",
    npmArgs: ["run", "deploy:indexes"],
    deploy: true,
  }),
]);

function isLoopbackHostname(hostname) {
  return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(
    hostname.toLowerCase(),
  );
}

function isLoopbackAddress(address) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
}

function isTrustedRequest(request, url, requireOrigin) {
  const address = request.socket.remoteAddress;
  if (address && !isLoopbackAddress(address)) return false;
  if (!isLoopbackHostname(url.hostname)) return false;
  if (!requireOrigin) return true;

  const origin = request.headers.origin;
  if (!origin || !request.headers.host) return false;
  try {
    const originUrl = new URL(origin);
    const requestOrigin = new URL(`http://${request.headers.host}`);
    return (
      originUrl.origin === requestOrigin.origin &&
      isLoopbackHostname(originUrl.hostname)
    );
  } catch {
    return false;
  }
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function npmInvocation(args, npmExecPath, platform) {
  if (npmExecPath) {
    return {
      command: process.execPath,
      args: [npmExecPath, ...args],
      shell: false,
    };
  }
  if (platform === "win32") {
    return { command: "npm.cmd", args, shell: true };
  }
  return { command: "npm", args, shell: false };
}

function stripAnsi(value) {
  return value.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
}

function appendOutput(job, streamName, chunk) {
  const decoder = job.decoders[streamName];
  const state = job.streamState[streamName];
  state.buffer += decoder.write(chunk);
  const lines = state.buffer.split(/\r\n|\n|\r/);
  state.buffer = lines.pop();
  for (const line of lines) {
    record(job, {
      type: "log",
      stream: streamName,
      line: stripAnsi(line).slice(0, maxLogLineLength),
    });
  }
}

function finishOutput(job, streamName) {
  const state = job.streamState[streamName];
  state.buffer += job.decoders[streamName].end();
  if (state.buffer) {
    record(job, {
      type: "log",
      stream: streamName,
      line: stripAnsi(state.buffer).slice(0, maxLogLineLength),
    });
  }
  state.buffer = "";
}

function record(job, event) {
  const entry = { ...event, at: new Date().toISOString() };
  job.events.push(entry);
  if (job.events.length > maxEvents) job.events.shift();
  const message = `data: ${JSON.stringify(entry)}\n\n`;
  for (const client of job.clients) client.write(message);
}

function summarizeJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    actionId: job.actionId,
    status: job.status,
    abortRequested: Boolean(job.abortRequested),
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    exitCode: job.exitCode,
    signal: job.signal,
  };
}

function countTestFiles(directory) {
  const ignoredDirectories = new Set([
    ".git",
    "coverage",
    "dist",
    "lib",
    "node_modules",
  ]);
  let count = 0;

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name))
        count += countTestFiles(resolve(directory, entry.name));
    } else if (/\.(?:spec|test)\.(?:[cm]?[jt]sx?)$/i.test(entry.name)) {
      count += 1;
    }
  }

  return count;
}

function readWorkspaceMetrics() {
  const firebaseConfig = JSON.parse(
    readFileSync(resolve(projectRoot, "firebase.json"), "utf8"),
  );
  const firestore = firebaseConfig.firestore;
  if (!firestore?.rules || !firestore?.indexes)
    throw new Error("Firebase Firestore rules and indexes must be configured.");

  const rules = readFileSync(resolve(projectRoot, firestore.rules), "utf8");
  const indexConfig = JSON.parse(
    readFileSync(resolve(projectRoot, firestore.indexes), "utf8"),
  );
  if (
    !Array.isArray(indexConfig.indexes) ||
    !Array.isArray(indexConfig.fieldOverrides)
  ) {
    throw new Error(
      "Firestore indexes must contain index and fieldOverrides arrays.",
    );
  }

  const functionIndex = readFileSync(
    resolve(projectRoot, "functions", "src", "index.ts"),
    "utf8",
  );
  const functionExports = new Set();
  for (const [, exportBlock] of functionIndex.matchAll(
    /export\s*\{([\s\S]*?)\}\s*from\s*["'][^"']+["']/g,
  )) {
    for (const entry of exportBlock.split(",")) {
      const name = entry
        .trim()
        .split(/\s+as\s+/)
        .at(-1);
      if (name) functionExports.add(name);
    }
  }

  const testRoots = ["src", "functions", "firebase", "scripts", ".github"];
  const testFiles = testRoots.reduce(
    (total, directory) =>
      total + countTestFiles(resolve(projectRoot, directory)),
    0,
  );
  const ruleBlocks = rules.match(/^\s*match\s+\/[^\r\n]*\{/gm) ?? [];

  return {
    testFiles,
    firestoreRuleBlocks: ruleBlocks.length,
    firestoreIndexes: indexConfig.indexes.length,
    firestoreFieldOverrides: indexConfig.fieldOverrides.length,
    cloudFunctions: functionExports.size,
  };
}

function summarizeTestRun(job) {
  const output = job.events
    .filter((event) => event.type === "log" && event.stream !== "system")
    .map((event) => event.line)
    .join("\n");
  let passed = null;
  let failed = null;
  let skipped = null;
  let total = null;

  const vitestSummary = output.match(/^\s*Tests\b[^(\r\n]*\(([\d,]+)\)/im);
  if (vitestSummary) {
    total = Number(vitestSummary[1].replaceAll(",", ""));
    const summaryLine = output
      .split(/\r?\n/)
      .find((line) => /^\s*Tests\b[^(\r\n]*\([\d,]+\)/i.test(line));
    const counts = [
      ...(summaryLine?.matchAll(/([\d,]+)\s+(passed|failed|skipped)\b/gi) ??
        []),
    ];
    const getCount = (label) => {
      const match = counts.find(
        ([, , name]) => name.toLowerCase() === label,
      )?.[1];
      return match === undefined ? null : Number(match.replaceAll(",", ""));
    };
    passed = getCount("passed");
    failed = getCount("failed");
    skipped = getCount("skipped");
    if (passed === null && (failed !== null || skipped !== null)) passed = 0;
    if (failed === null && passed !== null) failed = 0;
    if (skipped === null && passed !== null) skipped = 0;
  } else {
    const nodeSummary = output.match(/^\s*ℹ\s+tests?\s+([\d,]+)/im);
    const nodePassed = output.match(/^\s*ℹ\s+pass\s+([\d,]+)/im);
    const nodeFailed = output.match(/^\s*ℹ\s+fail\s+([\d,]+)/im);
    const nodeSkipped = output.match(/^\s*ℹ\s+skipped\s+([\d,]+)/im);
    const karmaSummary = output.match(/TOTAL:\s*([\d,]+)\s+SUCCESS/i);
    if (nodeSummary) {
      total = Number(nodeSummary[1].replaceAll(",", ""));
      passed = Number(nodePassed?.[1]?.replaceAll(",", "") ?? 0);
      failed = Number(nodeFailed?.[1]?.replaceAll(",", "") ?? 0);
      skipped = Number(nodeSkipped?.[1]?.replaceAll(",", "") ?? 0);
    } else if (karmaSummary) {
      total = Number(karmaSummary[1].replaceAll(",", ""));
      passed = total;
      failed = 0;
      skipped = 0;
    }
  }

  return {
    status: job.status,
    passed,
    failed,
    skipped,
    total,
    completedAt: job.completedAt,
  };
}

function createNpmAction(action, options) {
  const invocation = npmInvocation(
    action.npmArgs,
    options.npmExecPath,
    options.platform,
  );
  return options.spawnProcess(invocation.command, invocation.args, {
    cwd: projectRoot,
    detached: options.platform !== "win32",
    env: process.env,
    shell: invocation.shell,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxRequestBodyLength) {
        rejectBody(
          Object.assign(new Error("Request body is too large."), {
            statusCode: 413,
          }),
        );
        request.destroy();
      }
    });
    request.on("end", () => {
      if (!body) return resolveBody({});
      try {
        resolveBody(JSON.parse(body));
      } catch {
        rejectBody(
          Object.assign(new Error("Request body must be valid JSON."), {
            statusCode: 400,
          }),
        );
      }
    });
    request.on("error", rejectBody);
  });
}

export function createDashboardServer({
  npmExecPath = process.env.npm_execpath,
  platform = process.platform,
  spawnProcess = spawn,
  killProcess = (pid, signal) => process.kill(pid, signal),
} = {}) {
  const jobs = new Map();
  let activeJobId = null;
  let totalRuns = 0;

  function recentHistory(matchesAction) {
    return [...jobs.values()]
      .reverse()
      .filter((job) => matchesAction(job.actionId))
      .slice(0, 5)
      .map((job) => ({
        ...summarizeJob(job),
        label:
          actions.find((action) => action.id === job.actionId)?.label ??
          job.actionId,
      }));
  }

  function completeJob(job, status, exitCode, signal) {
    if (job.status !== "running") return;
    job.status = job.abortRequested ? "aborted" : status;
    job.completedAt = new Date().toISOString();
    job.exitCode = exitCode;
    job.signal = signal;
    job.child = null;
    if (activeJobId === job.id) activeJobId = null;
    record(job, {
      type: "status",
      status: job.status,
      exitCode,
      signal,
    });
  }

  function runAction(action) {
    totalRuns += 1;
    const job = {
      id: randomUUID(),
      actionId: action.id,
      status: "running",
      startedAt: new Date().toISOString(),
      completedAt: null,
      exitCode: null,
      signal: null,
      abortRequested: false,
      child: null,
      events: [],
      clients: new Set(),
      decoders: {
        stdout: new StringDecoder("utf8"),
        stderr: new StringDecoder("utf8"),
      },
      streamState: {
        stdout: { buffer: "" },
        stderr: { buffer: "" },
      },
    };
    jobs.set(job.id, job);
    activeJobId = job.id;
    record(job, { type: "status", status: "running", actionId: action.id });
    record(job, {
      type: "log",
      stream: "system",
      line: `Starting npm ${action.npmArgs.join(" ")}`,
    });

    try {
      const child = createNpmAction(action, {
        npmExecPath,
        platform,
        spawnProcess,
      });
      job.child = child;
      child.stdout.on("data", (chunk) => appendOutput(job, "stdout", chunk));
      child.stderr.on("data", (chunk) => appendOutput(job, "stderr", chunk));
      child.stdout.on("end", () => finishOutput(job, "stdout"));
      child.stderr.on("end", () => finishOutput(job, "stderr"));
      child.once("error", (error) => {
        record(job, {
          type: "log",
          stream: "stderr",
          line: `Could not start npm: ${error.message}`,
        });
        completeJob(job, "failed", 1, null);
      });
      child.once("close", (code, signal) => {
        finishOutput(job, "stdout");
        finishOutput(job, "stderr");
        completeJob(job, code === 0 ? "succeeded" : "failed", code, signal);
      });
    } catch (error) {
      record(job, {
        type: "log",
        stream: "stderr",
        line: `Could not start npm: ${error.message}`,
      });
      completeJob(job, "failed", 1, null);
    }

    for (const [id, previousJob] of jobs) {
      if (jobs.size <= 20) break;
      if (id !== activeJobId) jobs.delete(id);
    }
    return job;
  }

  function abortJob(job) {
    if (!job || job.status !== "running" || !job.child?.pid) return false;
    if (job.abortRequested) return true;

    job.abortRequested = true;
    record(job, {
      type: "log",
      stream: "system",
      line: `Abort requested for ${job.actionId}.`,
    });

    let fallbackRequested = false;
    function signalNpmProcess(reason) {
      if (fallbackRequested || !job.child || job.status !== "running") return;
      fallbackRequested = true;
      record(job, {
        type: "log",
        stream: "stderr",
        line: `Could not stop the process tree (${reason}); signaling npm directly.`,
      });
      try {
        if (!job.child.kill("SIGTERM")) {
          record(job, {
            type: "log",
            stream: "stderr",
            line: "The npm process did not accept the abort signal.",
          });
        }
      } catch (error) {
        record(job, {
          type: "log",
          stream: "stderr",
          line: `Could not signal npm: ${error.message}`,
        });
      }
    }

    if (platform === "win32") {
      try {
        const killer = spawnProcess(
          "taskkill.exe",
          ["/PID", String(job.child.pid), "/T", "/F"],
          {
            stdio: "ignore",
            windowsHide: true,
          },
        );
        killer.once("error", (error) => signalNpmProcess(error.message));
        killer.once("close", (code) => {
          if (code !== 0) signalNpmProcess(`taskkill exited with code ${code}`);
        });
      } catch (error) {
        signalNpmProcess(error.message);
      }
      return true;
    }
    try {
      killProcess(-job.child.pid, "SIGTERM");
    } catch (error) {
      signalNpmProcess(error.message);
    }
    return true;
  }

  const server = createServer(async (request, response) => {
    let url;
    try {
      if (!request.headers.host) throw new Error("Host header is required.");
      url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    } catch {
      sendJson(response, 400, { error: "Invalid request URL." });
      return;
    }
    if (!isTrustedRequest(request, url, request.method === "POST")) {
      sendJson(response, 403, {
        error: "This dashboard only accepts local, same-origin requests.",
      });
      return;
    }

    if (
      request.method === "GET" &&
      url.pathname === "/logo-primary-COQDrkLb.png"
    ) {
      response.writeHead(200, {
        "Cache-Control": "public, max-age=3600",
        "Content-Type": "image/png",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(
        readFileSync(
          resolve(projectRoot, "public", "logo-primary-COQDrkLb.png"),
        ),
      );
      return;
    }

    if (request.method === "GET" && url.pathname === "/") {
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(renderPage());
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      try {
        const latestJob = [...jobs.values()].at(-1) ?? null;
        const latestTestJob = [...jobs.values()]
          .reverse()
          .find((job) => job.actionId === "tests");
        sendJson(response, 200, {
          actions: actions.map((action) => ({
            id: action.id,
            label: action.label,
            description: action.description,
            deploy: !!action.deploy,
            npmArgs: action.npmArgs,
          })),
          activeJob: summarizeJob(jobs.get(activeJobId)),
          latestJob: summarizeJob(latestJob),
          history: {
            builds: recentHistory((actionId) =>
              ["build", "predeploy"].includes(actionId),
            ),
            deployments: recentHistory(
              (actionId) =>
                actions.find((action) => action.id === actionId)?.deploy,
            ),
          },
          metrics: {
            ...readWorkspaceMetrics(),
            commandRuns: totalRuns,
            latestTestRun: latestTestJob
              ? summarizeTestRun(latestTestJob)
              : null,
          },
        });
      } catch (error) {
        console.error(
          `[web] Could not read workspace metrics: ${error.message}`,
        );
        sendJson(response, 500, {
          error: "Could not read workspace metrics. Check the dashboard logs.",
        });
      }
      return;
    }

    const eventMatch = url.pathname.match(
      /^\/api\/jobs\/([a-f0-9-]+)\/events$/i,
    );
    if (request.method === "GET" && eventMatch) {
      const job = jobs.get(eventMatch[1]);
      if (!job) {
        sendJson(response, 404, { error: "Job not found." });
        return;
      }
      response.writeHead(200, {
        "Cache-Control": "no-cache, no-transform",
        "Content-Type": "text/event-stream; charset=utf-8",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
      });
      for (const event of job.events)
        response.write(`data: ${JSON.stringify(event)}\n\n`);
      if (job.status !== "running") {
        response.end();
        return;
      }
      job.clients.add(response);
      const heartbeat = setInterval(
        () => response.write(":keep-alive\n\n"),
        15000,
      );
      heartbeat.unref();
      response.on("close", () => {
        clearInterval(heartbeat);
        job.clients.delete(response);
      });
      return;
    }

    const actionMatch = url.pathname.match(/^\/api\/actions\/([a-z-]+)$/);
    if (request.method === "POST" && actionMatch) {
      const action = actions.find(({ id }) => id === actionMatch[1]);
      if (!action) {
        sendJson(response, 404, { error: "Unknown dashboard action." });
        return;
      }
      if (activeJobId) {
        sendJson(response, 409, {
          error:
            "Another command is already running. Wait for it to finish first.",
        });
        return;
      }
      const contentLength = Number(request.headers["content-length"] ?? 0);
      if (contentLength > maxRequestBodyLength) {
        sendJson(response, 413, { error: "Request body is too large." });
        return;
      }
      let body;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        if (!response.headersSent)
          sendJson(response, error.statusCode ?? 400, { error: error.message });
        return;
      }
      if (action.deploy && body.confirmed !== true) {
        sendJson(response, 428, {
          error: "Production deployment requires explicit confirmation.",
        });
        return;
      }
      const job = runAction(action);
      sendJson(response, 202, { job: summarizeJob(job) });
      return;
    }

    const abortMatch = url.pathname.match(
      /^\/api\/jobs\/([a-f0-9-]+)\/(?:abort|stop)$/i,
    );
    if (request.method === "POST" && abortMatch) {
      const job = jobs.get(abortMatch[1]);
      if (!job) {
        sendJson(response, 404, { error: "Job not found." });
        return;
      }
      if (!abortJob(job)) {
        sendJson(response, 409, {
          error: "Only a running command can be aborted.",
        });
        return;
      }
      sendJson(response, 202, { job: summarizeJob(job) });
      return;
    }

    sendJson(response, 404, { error: "Not found." });
  });

  return server;
}

function renderPage() {
  return readFileSync(
    resolve(projectRoot, "scripts", "web-dashboard.html"),
    "utf8",
  );
}

function startDashboard() {
  const requestedPort = Number(process.env.WEB_PORT ?? 4173);
  if (
    !Number.isInteger(requestedPort) ||
    requestedPort < 0 ||
    requestedPort > 65535
  ) {
    throw new Error("WEB_PORT must be an integer between 0 and 65535.");
  }
  const server = createDashboardServer();
  server.once("error", (error) => {
    console.error(`[web] Could not start dashboard: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(requestedPort, host, () => {
    const address = server.address();
    console.log(
      `[web] Openstay Command Center: http://${host}:${address.port}`,
    );
    console.log(
      "[web] Bound to loopback; deployment actions target Firebase project open-stay.",
    );
  });
  process.once("SIGINT", () => {
    server.close();
    process.exit(130);
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startDashboard();
}
