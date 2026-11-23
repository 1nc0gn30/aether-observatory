import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, '..');

// Isolate SQLite flight-recorder DB to a temp directory before importing recorder.js
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-obs-test-'));
const UNIT_DB = path.join(TMP_DIR, 'unit-flight.db');
const SERVER_DB = path.join(TMP_DIR, 'server-flight.db');
process.env.AETHER_DB = UNIT_DB;

const telemetry = await import('../src/telemetry.js');
const recorder = await import('../src/recorder.js');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return res.json();
    } catch (err) {
      lastErr = err;
    }
    await new Promise(r => setTimeout(r, 75));
  }
  throw new Error(`Server did not become healthy at ${baseUrl}: ${lastErr?.message || 'timeout'}`);
}

after(() => {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
});

describe('aether-observatory — telemetry module unit checks', () => {
  it('readMemory() returns real host memory metrics', () => {
    const mem = telemetry.readMemory();
    assert.equal(typeof mem.totalKb, 'number');
    assert.ok(mem.totalKb > 0, 'totalKb should be > 0');
    assert.ok(mem.usedPct >= 0 && mem.usedPct <= 100, 'usedPct within 0..100');
    assert.ok(mem.swapPct >= 0 && mem.swapPct <= 100, 'swapPct within 0..100');
  });

  it('readThermals(), readDiskIO(), readNet(), readListeners() return well-formed structures', () => {
    const thermals = telemetry.readThermals();
    assert.ok(Array.isArray(thermals.zones));
    assert.ok(Array.isArray(thermals.coreTemps));
    assert.ok(Array.isArray(telemetry.readDiskIO()));
    assert.ok(Array.isArray(telemetry.readNet()));
    assert.ok(Array.isArray(telemetry.readListeners()));
  });

  it('procUptime() and procCmdline() handle current PID and null safely', () => {
    assert.equal(telemetry.procUptime(null), null);
    assert.equal(telemetry.procCmdline(null), '');
    const up = telemetry.procUptime(process.pid);
    assert.equal(typeof up, 'number');
    assert.ok(up >= 0);
    const cmd = telemetry.procCmdline(process.pid);
    assert.equal(typeof cmd, 'string');
    assert.ok(cmd.length > 0);
  });

  it('liveFrame() and compactFrame() produce consistent telemetry payloads', async () => {
    const frame = await telemetry.liveFrame();
    assert.equal(typeof frame.ts, 'string');
    assert.equal(typeof frame.epoch, 'number');
    assert.ok(frame.cpu.coreCount >= 1);
    assert.equal(frame.cpu.coresPct.length, frame.cpu.coreCount);
    assert.ok(frame.memory.totalKb > 0);
    assert.ok(Array.isArray(frame.listening.ports));

    const compact = telemetry.compactFrame(frame);
    assert.equal(compact.epoch, frame.epoch);
    assert.equal(compact.ts, frame.ts);
    assert.equal(compact.load1, frame.cpu.load1);
    assert.equal(compact.memUsedPct, frame.memory.usedPct);
    assert.equal(compact.listeners, frame.listening.count);
    assert.deepEqual(compact.ports, frame.listening.ports);
  });
});

describe('aether-observatory — flight recorder unit checks', () => {
  it('inserts, lists, retrieves, and ranges snapshots in isolated SQLite DB', () => {
    assert.equal(recorder.DB_PATH, UNIT_DB);
    const t1 = Date.now() - 10_000;
    const t2 = Date.now();
    const f1 = {
      ts: new Date(t1).toISOString(), epoch: t1,
      load1: 0.5, busyPct: 12.0, packageC: 45.0, memUsedPct: 40.0,
      listeners: 2, ports: [3000, 8160], processes: 120
    };
    const f2 = {
      ts: new Date(t2).toISOString(), epoch: t2,
      load1: 1.75, busyPct: 42.5, packageC: 55.0, memUsedPct: 48.2,
      listeners: 3, ports: [3000, 8160, 9000], processes: 125
    };

    assert.equal(recorder.insertSnapshot(f1), true);
    assert.equal(recorder.insertSnapshot(f2), true);

    const list = recorder.listSnapshots(10);
    assert.equal(list.length, 2);
    assert.equal(list[0].epoch, t2);
    assert.equal(list[1].epoch, t1);

    const exact = recorder.getSnapshot(t1);
    assert.ok(exact);
    assert.equal(exact.epoch, t1);

    const near = recorder.getSnapshot(t2 + 1500);
    assert.ok(near);
    assert.equal(near.epoch, t2);

    const miss = recorder.getSnapshot(t1 - 120_000);
    assert.equal(miss, null);

    const range = recorder.rangeSnapshots(10);
    assert.equal(range.count, 2);
    assert.equal(range.oldest, t1);
    assert.equal(range.newest, t2);
  });

  it('diffFrames() computes spawned/terminated ports, thermal spikes, and deltas', () => {
    assert.equal(recorder.diffFrames(null, {}), null);
    const a = {
      ts: '2026-11-23T00:00:00.000Z', epoch: 1000,
      load1: 0.5, busyPct: 10.0, packageC: 45.0, memUsedPct: 30.0,
      ports: [3000, 8080], processes: 100
    };
    const b = {
      ts: '2026-11-23T00:00:10.000Z', epoch: 11000,
      load1: 1.25, busyPct: 35.5, packageC: 54.0, memUsedPct: 34.5,
      ports: [3000, 8160], processes: 104
    };
    const d = recorder.diffFrames(a, b);
    assert.deepEqual(d.spawnedPorts, [8160]);
    assert.deepEqual(d.terminatedPorts, [8080]);
    assert.equal(d.loadDelta, 0.75);
    assert.equal(d.busyDeltaPct, 25.5);
    assert.equal(d.thermalDeltaC, 9.0);
    assert.equal(d.thermalSpike, true);
    assert.equal(d.memDeltaPct, 4.5);
    assert.equal(d.processDelta, 4);
  });
});

describe('aether-observatory — CLI checks', () => {
  it('bin/aether-observatory --help exits 0 with usage output', () => {
    const out = execFileSync(path.join(ROOT, 'bin/aether-observatory'), ['--help'], {
      encoding: 'utf8',
      timeout: 5000
    });
    assert.match(out, /AETHER-OBSERVATORY/);
    assert.match(out, /status/);
    assert.match(out, /constellation/);
    assert.match(out, /snapshot/);
    assert.match(out, /serve/);
  });
});

describe('aether-observatory — ephemeral HTTP server contract', () => {
  let child = null;
  let port = 0;
  let baseUrl = '';

  before(async () => {
    port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.join(ROOT, 'src/server.js'), '--port', String(port)], {
      env: { ...process.env, AETHER_DB: SERVER_DB },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    await waitForHealth(baseUrl);
  });

  after(async () => {
    if (!child || child.exitCode !== null) return;
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, 2500);
      killTimer.unref();
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      child.kill('SIGTERM');
    });
  });

  it('GET / serves HTML workstation with 200', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/);
    const html = await res.text();
    assert.match(html, /AETHER-OBSERVATORY/);
  });

  it('GET /health returns 200 with service metadata', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'aether-observatory');
    assert.equal(body.port, port);
    assert.equal(body.bind, '127.0.0.1');
  });

  it('GET /api/telemetry and /api/telemetry/live return 200 with live frame', async () => {
    for (const ep of ['/api/telemetry', '/api/telemetry/live']) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.equal(res.status, 200, `${ep} should return 200`);
      const body = await res.json();
      assert.equal(typeof body.ts, 'string');
      assert.ok(body.cpu && body.cpu.coreCount >= 1);
      assert.ok(body.memory && body.memory.totalKb > 0);
    }
  });

  it('GET /api/constellation/nodes and /api/git/pulse return 200', async () => {
    const [cRes, gRes] = await Promise.all([
      fetch(`${baseUrl}/api/constellation/nodes`),
      fetch(`${baseUrl}/api/git/pulse`)
    ]);
    assert.equal(cRes.status, 200);
    const cBody = await cRes.json();
    assert.ok(Array.isArray(cBody.nodes));

    assert.equal(gRes.status, 200);
    const gBody = await gRes.json();
    assert.ok(Array.isArray(gBody.repos));
  });

  it('GET /api/snapshot/now, /api/timeline/snapshots, and /api/timeline/diff work end-to-end', async () => {
    const snapRes = await fetch(`${baseUrl}/api/snapshot/now`);
    assert.equal(snapRes.status, 200);
    const snapBody = await snapRes.json();
    assert.equal(snapBody.recorded, true);

    const listRes = await fetch(`${baseUrl}/api/timeline/snapshots?limit=10`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.ok(Array.isArray(listBody.frames));
    assert.ok(listBody.frames.length >= 1);

    const badDiff = await fetch(`${baseUrl}/api/timeline/diff`);
    assert.equal(badDiff.status, 400);

    const ep = listBody.frames[0].epoch;
    const diffRes = await fetch(`${baseUrl}/api/timeline/diff?t1=${ep}&t2=${ep}`);
    assert.equal(diffRes.status, 200);
    const diffBody = await diffRes.json();
    assert.deepEqual(diffBody.spawnedPorts, []);
    assert.deepEqual(diffBody.terminatedPorts, []);
  });

  it('enforces loopback-only CORS allowlist', async () => {
    const allowed = await fetch(`${baseUrl}/health`, { headers: { Origin: 'http://127.0.0.1:3000' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3000');

    const denied = await fetch(`${baseUrl}/health`, { headers: { Origin: 'https://untrusted.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
  });
});

describe('aether-observatory — production guardrail invariants', () => {
  it('public/robots.txt allows frontier crawlers and declares absolute Sitemap', () => {
    const txt = fs.readFileSync(path.join(ROOT, 'public/robots.txt'), 'utf8');
    for (const bot of ['User-agent: *', 'Googlebot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'Applebot']) {
      assert.ok(txt.includes(bot), `robots.txt missing ${bot}`);
    }
    assert.match(txt, /^Sitemap:\s+https:\/\/.+\/sitemap\.xml$/m);
  });

  it('public/sitemap.xml has valid urlset, canonical loc, and lastmod', () => {
    const xml = fs.readFileSync(path.join(ROOT, 'public/sitemap.xml'), 'utf8');
    assert.match(xml, /<urlset\b/);
    assert.match(xml, /<loc>https:\/\/[^<]+<\/loc>/);
    assert.match(xml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  });

  it('netlify.toml defines publish dir, security headers, and SPA catch-all redirect', () => {
    const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
    assert.match(toml, /publish\s*=\s*"public"/);
    assert.match(toml, /X-Frame-Options\s*=\s*"SAMEORIGIN"/);
    assert.match(toml, /X-Content-Type-Options\s*=\s*"nosniff"/);
    assert.match(toml, /Referrer-Policy\s*=\s*"strict-origin-when-cross-origin"/);
    assert.match(toml, /from\s*=\s*"\/\*"/);
    assert.match(toml, /to\s*=\s*"\/index\.html"/);
    assert.match(toml, /status\s*=\s*200/);
  });

  it('public/index.html has valid JSON-LD @graph, support links, and zero paywall stubs', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0">/);

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, 'Missing JSON-LD script block');
    const ld = JSON.parse(ldMatch[1]);
    assert.equal(ld['@context'], 'https://schema.org');
    assert.ok(Array.isArray(ld['@graph']), 'JSON-LD must contain @graph array');

    const hasApp = ld['@graph'].some(n => {
      const types = Array.isArray(n['@type']) ? n['@type'] : [n['@type']];
      return types.includes('WebApplication') || types.includes('SoftwareApplication');
    });
    const hasFaq = ld['@graph'].some(n => n['@type'] === 'FAQPage' && Array.isArray(n.mainEntity) && n.mainEntity.length >= 2);
    assert.ok(hasApp, 'JSON-LD @graph missing WebApplication/SoftwareApplication');
    assert.ok(hasFaq, 'JSON-LD @graph missing FAQPage with >=2 questions');

    assert.ok(html.includes('https://buy.stripe.com/3cIfZg27PdKo2D64Ocfw40X'), 'Missing Stripe Buy Us a Coffee link');
    assert.ok(html.includes('GG2eQbVh8ut1BK6j1A2tz7pSySdLpD38BgyEhGcxdXoK'), 'Missing Solana tip address');

    const lower = html.toLowerCase();
    for (const forbidden of ['depay', 'filter: blur(', 'license key', 'unlock pro', 'founding lifetime']) {
      assert.ok(!lower.includes(forbidden), `Forbidden paywall stub found: ${forbidden}`);
    }
  });
});
