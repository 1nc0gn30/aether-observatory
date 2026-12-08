<div align="center">

# AETHER-OBSERVATORY

Local telemetry workstation: 3D port constellation, SQLite flight recorder, MCP server, and WebAudio sonification on loopback.

![version](https://img.shields.io/badge/version-2.0.0-blue?style=flat-square)
![node](https://img.shields.io/badge/node-%3E%3D22-green?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square)
![deps](https://img.shields.io/badge/dependencies-0-green?style=flat-square)

</div>

| Port `127.0.0.1:8160` | Recorder `8,640 rows / 24 h @ 10 s` |
| --- | --- |
| Tests `18 blocks / 7 suites` | Runtime deps `0 (node:http + node:sqlite)` |

## 30-Second Quickstart

```bash
npm test                                   # node --test tests/test_observatory.mjs
aether-observatory serve --port 8160       # daemon on http://127.0.0.1:8160
aether-observatory status                  # daemon health + machine snapshot
```

Open `http://127.0.0.1:8160` (`?mode=&theme=&node=`, e.g. `?mode=braille&theme=light&node=8160`).

```mermaid
flowchart LR
    P[probes: /proc ss sensors git] --> D[daemon src/server.js :8160]
    D --> UI[public/index.html 3D + charts + sonorium]
    D --> DB[(data/aether-flight.db 8640 rows)]
    D --> SSE[/api/stream SSE 10s/]
    CLI[bin/aether-observatory] --> D
    MCP[src/mcp_server.js stdio] --> D
```

## CLI / API

| Interface | Form | Notes |
| --- | --- | --- |
| `aether-observatory --help / --version` | CLI | usage, `2.0.0` |
| `serve [--port 8160]` | CLI | `AETHER_PORT` override, binds `127.0.0.1` |
| `status / constellation / snapshot [--json]` | CLI | `GET /health`, `/api/constellation/nodes`, `POST /api/snapshot/now` |
| `mcp` | CLI | stdio JSON-RPC 2.0: `aether_observatory_telemetry`, `aether_constellation_nodes`, `aether_timeline_diff`, `aether_snapshot_now` |
| `GET /health`, `GET /api/health` | HTTP | `{status, service, version, port, bind, db, totalSnapshots}` |
| `GET /api/telemetry`, `/api/telemetry/live` | HTTP | cpu, thermals (`Package id 0`), fan, mem/swap, disk, net, ports |
| `GET /api/constellation/nodes` | HTTP | `ss -tlnp` + registry (`port, proto, pid, uptimeSec, latencyMs`, redacted cmdline) |
| `GET /api/git/pulse` | HTTP | 14 most active repos under `NULLAI_ROOT` (`~/NullAITech`) |
| `GET /api/timeline/snapshots?limit=` | HTTP | integer `1..2000`, returns `totalCount, count, frames` |
| `GET /api/timeline/diff?t1=&t2=` | HTTP | epoch-ms pair; `400` missing, `404` no snapshot |
| `GET /api/timeline/export.json`, `export.md` | HTTP | diff report download, `t1/t2` optional |
| `POST /api/snapshot/now` | HTTP | records frame; `GET` returns `405` |
| `GET /api/stream` | SSE | compact frame on connect, then every `10 s` |
| `GET /api/providers`, `POST /api/ai/analyze` | HTTP | local provider detect + triage, offline rule fallback |

Loopback CORS only (`127.0.0.1`, `localhost`, `[::1]`, `zoth.nullai.tech`); foreign `Origin` returns `403`. Env: `AETHER_PORT`, `AETHER_DB`, `NULLAI_ROOT`.

<details>
<summary>Repository tree</summary>

```
aether-observatory/
├── bin/aether-observatory        # sh entry (serve | mcp | CLI)
├── bin/aether-observatory.js     # CLI: status constellation snapshot mcp serve
├── src/server.js                 # daemon 127.0.0.1:8160, API + SSE + static
├── src/telemetry.js              # /proc ss sensors git probes, NULLAI_ROOT
├── src/recorder.js               # SQLite ring buffer, data/aether-flight.db
├── src/mcp_server.js             # stdio JSON-RPC 2.0, 4 tools
├── src/ai_triage.js              # provider detect + offline rules
├── public/index.html             # workstation UI (?mode=&theme=&node=)
├── public/js/                    # app constellation timemachine sonifier deeplink intro
├── public/css/                   # app tokens
├── tests/test_observatory.mjs    # 18 blocks, 7 suites, temp DB isolate
├── netlify.toml                  # static publish public/, SAMEORIGIN
└── package.json                  # start serve mcp test, node >=22
```

</details>

## License

MIT. By Neal Frazier Tech ([@1nc0gn30](https://github.com/1nc0gn30)) / [NullAI Platform](https://nullai.tech). Support: [ coffee](https://buy.stripe.com/3cIfZg27PdKo2D64Ocfw40X) · Solana `GG2eQbVh8ut1BK6j1A2tz7pSySdLpD38BgyEhGcxdXoK`.
