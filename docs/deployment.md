# Deployment (dev → prod)

The same `docker-compose.yml` runs on the dev box and the production Proxmox LXC — **only `.env`
changes** (host IP, serial ports, Wazuh target). Develop and fully test here with the boards
attached, then move the repo and bring it up on the LXC.

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'primaryColor': '#0a0e12',
    'primaryTextColor': '#fff',
    'primaryBorderColor': '#35E0C4',
    'lineColor': '#35E0C4',
    'secondaryColor': '#0a0e12',
    'tertiaryColor': '#0a0e12',
    'actorBkg': '#0a0e12',
    'actorBorder': '#35E0C4',
    'actorTextColor': '#fff',
    'signalColor': '#35E0C4',
    'signalTextColor': '#6B7C8C',
    'noteBkgColor': '#0a0e12',
    'noteBorderColor': '#9B8CFF',
    'noteTextColor': '#C9D6DF',
    'labelBoxBkgColor': '#0a0e12',
    'labelBoxBorderColor': '#9B8CFF',
    'labelTextColor': '#fff',
    'loopTextColor': '#6B7C8C',
    'activationBkgColor': '#11171d',
    'activationBorderColor': '#35E0C4',
    'fontFamily': 'monospace'
  }
}}%%
flowchart TB
    subgraph DEV["Dev box"]
        D1["git clone · init.sh"] --> D2["flash boards<br/>docs/flashing.md"]
        D2 --> D3["docker compose up<br/>sim or real boards"]
        D3 --> D4["tests + console check"]
    end
    subgraph PROD["Proxmox host → unprivileged LXC"]
        P1["USB passthrough<br/>cgroup2 allow + by-path binds"] --> P2["stat: character device?"]
        P2 --> P3["git pull · .env only differs"]
        P3 --> P4["docker compose up -d --build"]
    end
    D4 -- "git push / pull" --> P3
    P4 --> Z["Wazuh manager"]

    style DEV fill:transparent,stroke:#35E0C4,stroke-width:1px,stroke-dasharray: 5 5,color:#fff
    style PROD fill:transparent,stroke:#9B8CFF,stroke-width:1px,stroke-dasharray: 5 5,color:#fff
    style D1 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style D2 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style D3 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style D4 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style P1 fill:#0a0e12,stroke:#9B8CFF,stroke-width:2px,color:#fff
    style P2 fill:#0a0e12,stroke:#F5A623,stroke-width:2px,color:#fff
    style P3 fill:#0a0e12,stroke:#9B8CFF,stroke-width:2px,color:#fff
    style P4 fill:#0a0e12,stroke:#9B8CFF,stroke-width:3px,color:#fff
    style Z fill:#0a0e12,stroke:#FF4D5E,stroke-width:2px,color:#fff
```


## Dev machine

```bash
bash init.sh
# boards flashed with the v2 firmware? set SERIAL_BAUD=921600 in .env (docs/flashing.md)
docker compose up -d --build
# open http://<HOST_IP>:4100
```

Verified working: the containerized reader opens the tty with DTR/RTS low and ingests real frames;
band is auto-detected from each board's boot event.

## Production LXC (Proxmox)

1. `git clone` the repo onto the LXC, `bash init.sh`, edit `.env` for the prod host/Wazuh, and set
   `SERIAL_BAUD` to the firmware's speed.
2. Plug the two boards into the Proxmox host and pass them into the LXC (below).
3. Flash them from inside the LXC if they are not on the v2 firmware yet: [flashing.md](flashing.md).
   `flash.py` needs only Python and `uv`, and the passthrough below is all the access it needs.
4. `docker compose up -d --build`.

### USB passthrough into an **unprivileged** LXC

This section is for boards on a USB-UART bridge (`/dev/ttyUSB*`). Boards streaming on their native USB
port (firmware 2.1.0 and later) pass through as a directory of stable nodes instead: see
[hardware.md](hardware.md#native-usb-firmware-210).

Unprivileged LXCs can't see host USB serial devices by default. On the **Proxmox host**, find the
adapters and add to the container config (`/etc/pve/lxc/<vmid>.conf`):

```
# major:minor of /dev/ttyUSB* — check with: ls -l /dev/ttyUSB*
lxc.cgroup2.devices.allow: c 188:* rwm
# bind each physical USB port (find yours with: ls -l /dev/serial/by-path/)
lxc.mount.entry: /dev/serial/by-path/<port-of-board-A> dev/ttyUSB0 none bind,optional,create=file
lxc.mount.entry: /dev/serial/by-path/<port-of-board-B> dev/ttyUSB1 none bind,optional,create=file
```

Restart the container. Inside it, check that both are real devices before starting the stack:

```bash
stat -c '%F' /dev/ttyUSB0 /dev/ttyUSB1    # "character special file", never "regular empty file"
```

Docker's `devices:` mapping in `docker-compose.yml` then passes them to the `sensor` container.

> **Why `by-path`.** Binding `/dev/ttyUSB0` directly works until the host re-enumerates and the names
> swap; SPECTRE itself does not mind (it reads each board's band from its boot line), but a bind to a
> name that is briefly absent at container start leaves an **empty file** in its place, silently.
> `/dev/serial/by-id/` would be ideal, but many CH340 adapters have no USB serial number and both
> boards collapse into one link. `by-path` names the physical port, so keep each board in its port.
> More in [hardware.md](hardware.md#stable-port-names).

### Fallback: reader on the host

If device-cgroup passthrough is blocked in your environment, run the reader on the LXC host and
point it at the containerized API — the reader is modular (`SerialReader` + `Parser` feed
`Pipeline.ingest`), so a thin host script can POST/stream frames in. Containerized passthrough is
the supported default.

## Resource notes

`docker-compose.yml` caps the `sensor` at 512M / 1 CPU and `web` at 384M / 0.75 CPU to respect the
host RAM guard. Adjust `deploy.resources` if you raise the LXC's limits.

## HTTPS (optional)

### nginx overlay

`docker-compose.tls.yml` puts one HTTPS origin in front of the console. An nginx container terminates
TLS and is the only thing published:

| Path | Goes to |
|---|---|
| `/api/`, `/health`, `/ws` | sensor (8100) |
| everything else | web app (3000) |
| `http://` on port 80 | `301` to `https://SPECTRE_TLS_HOST` |

Plain 4100 and 8100 stop being published. The overlay also hardens the containers: `sensor` and `web`
drop every Linux capability, nginx keeps only `NET_BIND_SERVICE`, `CHOWN`, `SETUID` and `SETGID` (its
master binds 80/443 and reads the key as root, then its workers run as `nginx`), and all three run
with `no-new-privileges`. The nginx image is pinned by version and digest; Dependabot proposes patch
bumps. Needs Docker Compose 2.24 or later.

1. Put the certificate and its unencrypted key on the host. The defaults are `deploy/tls/spectre.crt`
   and `deploy/tls/spectre.key` (git-ignored); point `SPECTRE_TLS_CERT` / `SPECTRE_TLS_KEY` elsewhere
   if you keep them outside the repo. Keep the key `0600`, owned by root. If your CA has an
   intermediate, `spectre.crt` is the full chain, leaf first.
2. Set the HTTPS origin in `.env`:

   ```bash
   SPECTRE_TLS_HOST=spectre.example.internal            # the name in the certificate
   NEXT_PUBLIC_API_BASE=https://spectre.example.internal
   SPECTRE_WEB_ORIGINS=https://spectre.example.internal
   COMPOSE_FILE=docker-compose.yml:docker-compose.tls.yml   # after any other overlay, e.g. usb
   ```

3. Rebuild and start. The web image must be rebuilt: `NEXT_PUBLIC_API_BASE` is baked in at build
   time, so an image built for `http://HOST:8100` keeps calling that address.

   ```bash
   docker compose up -d --build
   ```

`TLS_HTTP_PORT` / `TLS_HTTPS_PORT` move the published ports (default 80 / 443). The redirect on 80
always points at port 443, so change the HTTPS port only if nothing relies on that redirect.

**Client addresses.** The overlay sets `FORWARDED_ALLOW_IPS=*` on the sensor, so uvicorn takes the
client address and scheme from `X-Forwarded-For` and `X-Forwarded-Proto`. That is safe here because
8100 is no longer published: only containers on `spectre-net` reach the sensor, and nginx overwrites
`X-Forwarded-For` with the real peer instead of appending to it. The login limiter then counts
failures per client rather than per proxy. Behind any other proxy, set `FORWARDED_ALLOW_IPS` to that
proxy's address, never `*` while 8100 is reachable from elsewhere.

**Session cookie.** `SPECTRE_SECURE_COOKIE` decides when the session cookie carries `Secure`:

| Value | Secure when |
|---|---|
| `auto` (default) | the request arrived over HTTPS, directly or as `X-Forwarded-Proto: https` from a trusted proxy |
| `true` | always (an HTTPS-only console) |
| `false` | never |

With the overlay, `auto` is enough. Any other value stops the sensor at start-up.

**Check it** with `deploy/tls/smoke/smoke.sh`: it brings the overlay up with echo stubs in place of the
sensor and web app and checks the routes, forwarded headers, redirect, published ports, capabilities
and the digest pin. CI runs it on every push.

### Nginx Proxy Manager

To front the console with an existing Nginx Proxy Manager instead (TLS and access control in NPM):

```bash
docker compose -f docker-compose.yml -f docker-compose.npm.yml up -d
```

Set `FORWARDED_ALLOW_IPS` on the sensor to NPM's address so the login limiter and the Secure cookie
see the real client and scheme.

_Author: gurvinny · Project: SPECTRE_
