import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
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
    canStop: true,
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
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    exitCode: job.exitCode,
    signal: job.signal,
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
} = {}) {
  const jobs = new Map();
  let activeJobId = null;

  function completeJob(job, status, exitCode, signal) {
    if (job.status !== "running") return;
    job.status = status;
    job.completedAt = new Date().toISOString();
    job.exitCode = exitCode;
    job.signal = signal;
    job.child = null;
    if (activeJobId === job.id) activeJobId = null;
    record(job, { type: "status", status, exitCode, signal });
  }

  function runAction(action) {
    const job = {
      id: randomUUID(),
      actionId: action.id,
      status: "running",
      startedAt: new Date().toISOString(),
      completedAt: null,
      exitCode: null,
      signal: null,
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

  function stopServingJob(job) {
    if (
      !job ||
      job.status !== "running" ||
      job.actionId !== "serve" ||
      !job.child?.pid
    )
      return false;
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
        killer.once("error", () => job.child?.kill("SIGTERM"));
      } catch {
        job.child.kill("SIGTERM");
      }
      return true;
    }
    try {
      process.kill(-job.child.pid, "SIGTERM");
    } catch {
      job.child.kill("SIGTERM");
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

    if (request.method === "GET" && url.pathname === "/") {
      response.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        "Content-Type": "text/html; charset=utf-8",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(renderPage());
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/state") {
      const latestJob = [...jobs.values()].at(-1) ?? null;
      sendJson(response, 200, {
        actions: actions.map(({ id, label, description, deploy, canStop }) => ({
          id,
          label,
          description,
          deploy: !!deploy,
          canStop: !!canStop,
        })),
        activeJob: summarizeJob(jobs.get(activeJobId)),
        latestJob: summarizeJob(latestJob),
      });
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

    const stopMatch = url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)\/stop$/i);
    if (request.method === "POST" && stopMatch) {
      const job = jobs.get(stopMatch[1]);
      if (!job) {
        sendJson(response, 404, { error: "Job not found." });
        return;
      }
      if (!stopServingJob(job)) {
        sendJson(response, 409, {
          error:
            "Only the running app server can be stopped from this dashboard.",
        });
        return;
      }
      record(job, {
        type: "log",
        stream: "system",
        line: "Stop requested for the app server.",
      });
      sendJson(response, 202, { job: summarizeJob(job) });
      return;
    }

    sendJson(response, 404, { error: "Not found." });
  });

  return server;
}

function renderPage() {
  const pageActions = JSON.stringify(
    actions.map(({ id, label, description, deploy, canStop }) => ({
      id,
      label,
      description,
      deploy: !!deploy,
      canStop: !!canStop,
    })),
  ).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Openstay Command Center</title>
  <style>
    :root{color-scheme:dark;--bg:#111827;--panel:#1f2937;--line:#374151;--text:#f3f4f6;--muted:#9ca3af;--accent:#34d399;--danger:#f87171}
    *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
    main{max-width:1100px;margin:0 auto;padding:32px 20px}h1{margin:0 0 6px;font-size:clamp(1.7rem,4vw,2.3rem)}h2{font-size:1rem;margin:0}
    .muted{color:var(--muted)}.notice{border:1px solid #92400e;background:#451a03;color:#fde68a;border-radius:10px;padding:12px 14px;margin:22px 0}
    .layout{display:grid;grid-template-columns:minmax(260px,360px) 1fr;gap:18px}.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:18px}
    .actions{display:grid;gap:10px;margin-top:14px}.action{display:flex;flex-direction:column;align-items:flex-start;gap:3px;text-align:left;width:100%;border:1px solid var(--line);border-radius:9px;padding:11px 13px;color:var(--text);background:#273449;cursor:pointer}
    .action:hover:not(:disabled){border-color:var(--accent);background:#293b4d}.action.deploy{border-color:#92400e;background:#422006}.action.deploy:hover:not(:disabled){border-color:#fbbf24}
    button:disabled{opacity:.5;cursor:not-allowed}.action small{color:var(--muted)}.toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px}
    #status{font-weight:700}.status-running{color:#fbbf24}.status-succeeded{color:var(--accent)}.status-failed{color:var(--danger)}
    #stop{display:none;border:1px solid #991b1b;background:#7f1d1d;color:#fff;border-radius:8px;padding:8px 12px;cursor:pointer}
    #logs{height:520px;overflow:auto;background:#080d16;border:1px solid #111827;border-radius:8px;padding:12px;font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
    .log-line{display:block}.log-time{color:#6b7280}.log-stream{color:#93c5fd}.log-stream.stderr{color:#fca5a5}.log-stream.system{color:#6ee7b7}
    @media(max-width:760px){main{padding:20px 12px}.layout{grid-template-columns:1fr}#logs{height:360px}}
  </style>
</head>
<body>
  <main>
    <h1>Openstay Command Center</h1>
    <div class="muted">Run project scripts and follow their output live.</div>
    <div class="notice"><strong>Production actions:</strong> Hosting, Functions, Firestore rules, and indexes deploy to the <code>open-stay</code> Firebase project. Each requires confirmation. Only start deployments when authorized.</div>
    <div class="layout">
      <section class="panel" aria-labelledby="actions-title">
        <h2 id="actions-title">Actions</h2>
        <div id="actions" class="actions"></div>
        <div class="toolbar">
          <span id="status" role="status" aria-live="polite">Idle</span>
          <button id="stop" type="button">Stop app server</button>
        </div>
      </section>
      <section class="panel" aria-labelledby="logs-title">
        <h2 id="logs-title">Execution log</h2>
        <p class="muted">Commands run one at a time. Output streams here as each step executes.</p>
        <div id="logs" role="log" aria-live="polite" aria-relevant="additions"></div>
      </section>
    </div>
  </main>
  <script>
    const actions = ${pageActions};
    const actionList = document.querySelector('#actions');
    const statusNode = document.querySelector('#status');
    const logs = document.querySelector('#logs');
    const stopButton = document.querySelector('#stop');
    let currentJob = null;
    let eventSource = null;

    function setControls(isRunning, canStop) {
      for (const button of actionList.querySelectorAll('button')) button.disabled = isRunning;
      stopButton.style.display = isRunning && canStop ? 'inline-block' : 'none';
    }

    function appendLog(event) {
      if (event.type === 'status') {
        statusNode.textContent = event.status === 'running'
          ? 'Running: ' + (actions.find((action) => action.id === event.actionId)?.label ?? currentJob?.actionId ?? 'command')
          : event.status === 'succeeded' ? 'Completed successfully' : 'Failed (exit ' + event.exitCode + ')';
        statusNode.className = 'status-' + event.status;
        if (event.status !== 'running') {
          setControls(false, false);
          if (eventSource) eventSource.close();
        }
      }
      if (event.type !== 'log') return;
      const line = document.createElement('span');
      line.className = 'log-line';
      const time = document.createElement('span');
      time.className = 'log-time';
      time.textContent = new Date(event.at).toLocaleTimeString() + ' ';
      const stream = document.createElement('span');
      stream.className = 'log-stream ' + event.stream;
      stream.textContent = '[' + event.stream + '] ';
      const text = document.createElement('span');
      text.textContent = event.line;
      line.append(time, stream, text);
      logs.append(line);
      while (logs.childElementCount > 1500) logs.firstElementChild.remove();
      logs.scrollTop = logs.scrollHeight;
    }

    function watchJob(job) {
      currentJob = job;
      setControls(job.status === 'running', job.actionId === 'serve');
      eventSource?.close();
      eventSource = new EventSource('/api/jobs/' + encodeURIComponent(job.id) + '/events');
      eventSource.onmessage = (message) => appendLog(JSON.parse(message.data));
      eventSource.onerror = () => {
        if (eventSource?.readyState === EventSource.CLOSED) eventSource.close();
      };
    }

    async function runAction(action) {
      let confirmed = false;
      if (action.deploy) {
        confirmed = window.confirm('This deploys ' + action.label + ' to the production Firebase project open-stay. Continue?');
        if (!confirmed) return;
      }
      try {
        const response = await fetch('/api/actions/' + action.id, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmed }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Could not start command.');
        logs.replaceChildren();
        statusNode.textContent = 'Starting…';
        watchJob(result.job);
      } catch (error) {
        statusNode.textContent = error.message;
        statusNode.className = 'status-failed';
      }
    }

    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'action' + (action.deploy ? ' deploy' : '');
      button.addEventListener('click', () => runAction(action));
      const label = document.createElement('strong');
      label.textContent = action.label;
      const description = document.createElement('small');
      description.textContent = action.description;
      button.append(label, description);
      actionList.append(button);
    }

    stopButton.addEventListener('click', async () => {
      if (!currentJob) return;
      stopButton.disabled = true;
      try {
        const response = await fetch('/api/jobs/' + encodeURIComponent(currentJob.id) + '/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Could not stop app server.');
        appendLog({ type: 'log', stream: 'system', at: new Date().toISOString(), line: 'Stop requested.' });
      } catch (error) {
        statusNode.textContent = error.message;
      } finally {
        stopButton.disabled = false;
      }
    });

    fetch('/api/state')
      .then((response) => response.json())
      .then((state) => {
        const job = state.activeJob ?? state.latestJob;
        if (job) watchJob(job);
      })
      .catch((error) => {
        statusNode.textContent = 'Could not load dashboard state: ' + error.message;
        statusNode.className = 'status-failed';
      });
  </script>
</body>
</html>`;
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
