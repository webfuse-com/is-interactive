#!/usr/bin/env python3


"""
Run WebArena sites locally from containers, following eval/webarena/environment_docker/README.md.

python3 eval/eval_webarena/sites.py start     Start the sites, configure them for local URLs, wait until all are up
python3 eval/eval_webarena/sites.py stop      Stop all sites
python3 eval/eval_webarena/sites.py reset     Recreate stateful sites from images
python3 eval/eval_webarena/sites.py status    Healt-check every site URL

- shopping (7770)
- shopping admin (7780)
- forum/reddit (9999)
- gitlab (8023)
- wikipedia (8888),
- homepage (4399).
"""


import argparse
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request


HERE = os.path.dirname(os.path.abspath(__file__))
EVAL_DIR = os.path.dirname(HERE)
HOMEPAGE_SRC = os.path.join(EVAL_DIR, "webarena", "environment_docker", "webarena-homepage")
WIKI_ZIM = "wikipedia_en_all_maxi_2022-05.zim"
KIWIX_IMAGE = "ghcr.io/kiwix/kiwix-serve:3.3.0"
SITES = {
    "shopping": {"image": "am1n3e/webarena-verified-shopping", "port": 7770, "internal": 80},
    "shopping_admin": {"image": "am1n3e/webarena-verified-shopping_admin", "port": 7780, "internal": 80},
    "forum": {"image": "am1n3e/webarena-verified-reddit", "port": 9999, "internal": 80},
    "gitlab": {"image": "am1n3e/webarena-verified-gitlab", "port": 8023, "internal": 8023},
}


def urls(host: str) -> dict:
    return {
        "SHOPPING": f"http://{host}:7770",
        "SHOPPING_ADMIN": f"http://{host}:7780/admin",
        "REDDIT": f"http://{host}:9999",
        "GITLAB": f"http://{host}:8023",
        "MAP": f"http://{host}:3000",   # not hosted locally; map tasks are skipped
        "WIKIPEDIA": f"http://{host}:8888/wikipedia_en_all_maxi_2022-05/A/User:The_other_Kiwix_guy/Landing",
        "HOMEPAGE": f"http://{host}:4399",
    }

def health_urls(host: str, wikipedia: bool = True) -> dict:
    u = urls(host)
    checks = {
        "shopping": u["SHOPPING"],
        "shopping_admin": u["SHOPPING_ADMIN"],
        "forum": u["REDDIT"] + "/forums/all",
        "gitlab": u["GITLAB"] + "/explore",
        "wikipedia": u["WIKIPEDIA"],
        "homepage": u["HOMEPAGE"]
    }

    if not wikipedia:
        del checks["wikipedia"]

    return checks

def wikipedia_available(data_dir: str) -> bool:
    zim = os.path.join(data_dir, WIKI_ZIM)

    return os.path.exists(zim) and not os.path.exists(zim + ".aria2")

def log(msg: str) -> None:
    print(f"[sites] {msg}", flush=True)

def docker(*args: str, check: bool = True, quiet: bool = False) -> subprocess.CompletedProcess:
    out = subprocess.DEVNULL if quiet else None

    return subprocess.run(["docker", *args], check=check, stdout=out, stderr=out)

def exists(kind: str, name: str) -> bool:  # kind: "image" or "container"
    return docker(kind, "inspect", name, check=False, quiet=True).returncode == 0

def container_id(name: str) -> str:
    return subprocess.run(["docker", "inspect", "-f", "{{.Id}}", name],
                          capture_output=True, text=True).stdout.strip()

def retry(desc: str, fn, timeout: float, interval: float = 15) -> None:
    deadline = time.time() + timeout
    while True:
        if fn():
            return

        if time.time() > deadline:
            sys.exit(f"[sites] timed out: {desc}")

        log(f"waiting: {desc}")

        time.sleep(interval)

def check_prerequisites(data_dir: str) -> None:
    missing = [f"docker pull {SITES[n]['image']}" for n in SITES if not exists("image", SITES[n]["image"])]

    if not exists("image", KIWIX_IMAGE):
        missing.append(f"docker pull {KIWIX_IMAGE}")
    try:
        import flask
    except ImportError:
        missing.append("Install Flask for the homepage")

    if missing:
        sys.exit("[sites] missing prerequisites (see README, Sites):\n  " + "\n  ".join(missing))

def run_container(name: str, run_args: list) -> bool:
    cname = f"webarena-{name}"
    if exists("container", cname):
        docker("start", cname, quiet=True)

        return False

    log(f"creating {cname}")

    docker("run", "-d", "--name", cname, *run_args, quiet=True)

    return True

def configure(name: str, host: str, state_dir: str, created: bool) -> None:
    cname = f"webarena-{name}"
    base = f"http://{host}:{SITES[name]['port']}"
    marker = os.path.join(state_dir, f"{name}.configured")
    state = f"{container_id(cname)} {base}"

    if not created and not (os.path.exists(marker) and open(marker).read() == state):
        log(
            f"re-initializing {name} for {base}"
            + (" (gitlab: several minutes)" if name == "gitlab" else "")
        )

        retry(
            f"{name} init",
            lambda: docker(
                "exec",
                cname,
                "env-ctrl",
                "init",
                "--base-url",
                base,
                check=False,
                quiet=True,
            ).returncode == 0,
            timeout=1800,
            interval=30,
        )

    with open(marker, "w") as f:
        f.write(state)

def site_up(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=20) as resp:
            return resp.status < 500
    except urllib.error.HTTPError as e:
        return e.code < 500
    except (urllib.error.URLError, OSError):
        return False

def start_homepage(host: str, state_dir: str) -> None:
    pidfile = os.path.join(state_dir, "homepage.pid")
    if os.path.exists(pidfile):
        try:
            os.kill(int(open(pidfile).read()), 0)
            return  # already running
        except (OSError, ValueError):
            pass

    home = os.path.join(state_dir, "homepage")
    shutil.copytree(HOMEPAGE_SRC, home, dirs_exist_ok=True)
    index = os.path.join(home, "templates", "index.html")

    with open(index) as f:
        html = f.read().replace("<your-server-hostname>", f"http://{host}")
    with open(index, "w") as f:
        f.write(html)

    log("starting homepage")

    proc = subprocess.Popen([sys.executable, "-m", "flask", "run", "--host=0.0.0.0", "--port=4399"],
                            cwd=home, start_new_session=True, stdin=subprocess.DEVNULL,
                            stdout=open(os.path.join(state_dir, "homepage.log"), "a"), stderr=subprocess.STDOUT)
    with open(pidfile, "w") as f:
        f.write(str(proc.pid))

def stop_homepage(state_dir: str) -> None:
    pidfile = os.path.join(state_dir, "homepage.pid")

    if os.path.exists(pidfile):
        try:
            os.killpg(int(open(pidfile).read()), signal.SIGTERM)
        except (OSError, ValueError):
            pass

        os.remove(pidfile)

def start(args) -> None:
    os.makedirs(args.state_dir, exist_ok=True)

    check_prerequisites(args.data_dir)
    created = {}

    for name, site in SITES.items():
        base = f"http://{args.host}:{site['port']}"
        created[name] = run_container(name, [ "-p", f"{site['port']}:{site['internal']}",
                                              "-e", f"WA_ENV_CTRL_EXTERNAL_SITE_URL={base}", site["image"] ])

    wikipedia = wikipedia_available(args.data_dir)

    if wikipedia:
        run_container("wikipedia", ["-v", f"{args.data_dir}:/data", "-p", "8888:80", KIWIX_IMAGE, WIKI_ZIM])
    else:
        log(f"no {WIKI_ZIM} in {args.data_dir}: Wikipedia not hosted (evaluate with --without-wikipedia)")

    start_homepage(args.host, args.state_dir)

    for name in SITES:
        configure(name, args.host, args.state_dir, created[name])
    for name, url in health_urls(args.host, wikipedia).items():
        retry(f"{name} at {url}", lambda u=url: site_up(u), timeout=1800)

    log("all sites up")

def stop(args) -> None:
    for name in [*SITES, "wikipedia"]:
        docker("stop", f"webarena-{name}", check=False, quiet=True)

    stop_homepage(args.state_dir)

    log("stopped")

def reset(args) -> None:
    for name in SITES:
        docker("rm", "-f", f"webarena-{name}", check=False, quiet=True)
        marker = os.path.join(args.state_dir, f"{name}.configured")

        if os.path.exists(marker):
            os.remove(marker)

    log("Removed stateful site containers; recreating from images")

    start(args)

def status(args) -> None:
    ok = True

    for name, url in health_urls(args.host, wikipedia_available(args.data_dir)).items():
        up = site_up(url)
        ok &= up
        print(f"{'UP  ' if up else 'DOWN'} {name:15} {url}")

    sys.exit(0 if ok else 1)

def incus(*a: str, check: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(["incus", *a], check=check, capture_output=True, text=True)

def incus_ip(name: str) -> str:
    out = incus("list", name, "-c", "4", "-f", "csv").stdout

    for ip, iface in re.findall(r"([0-9.]+) \(([^)]+)\)", out):
        if not iface.startswith(("docker", "br-", "veth", "lo")):
            return ip

    return ""

def via_incus(args) -> None:
    name = args.incus

    agent_up = lambda: incus("exec", name, "--", "true").returncode == 0

    if args.command in ("start", "reset"):
        incus("start", name)  # no-op if already running
        retry(f"Incus instance {name}", agent_up, timeout=300, interval=5)
    elif not agent_up():
        log(f"Incus instance {name} is not running")

        sys.exit(1 if args.command == "status" else 0)

    retry(f"IP address of {name}", lambda: bool(incus_ip(name)), timeout=120, interval=5)
    host = args.host or incus_ip(name)

    if args.command == "status":
        args.host = host

        return status(args)

    inner = [
        "incus",
        "exec",
        name,
        "--",
        "python3",
        f"{args.incus_path}/eval/eval_webarena/sites.py",
        args.command,
        "--host",
        host,
        "--state_dir",
        "/var/lib/webarena-sites",
    ]

    if subprocess.run(inner).returncode != 0:
        sys.exit(1)
    if args.command == "stop":
        incus("stop", name)

        log(f"stopped Incus instance {name}")

def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("command", choices=["start", "stop", "reset", "status"])
    p.add_argument("--host", default=None, help="hostname the browser uses to reach the sites "
                   "(default: localhost, or the instance's IP with --incus)")
    p.add_argument("--data_dir", default=os.environ.get("WEBARENA_DATA_DIR", os.path.join(EVAL_DIR, ".sites")))
    p.add_argument("--state_dir", default=None, help="config markers and homepage files (default: data dir)")
    p.add_argument("--incus", metavar="INSTANCE", help="run the sites inside this Incus instance (container or VM)")
    p.add_argument("--incus_path", default="/project", help="where the project is mounted in the instance")

    args = p.parse_args()
    args.data_dir = os.path.abspath(args.data_dir)
    args.state_dir = os.path.abspath(args.state_dir or args.data_dir)

    if args.incus:
        return via_incus(args)

    args.host = args.host or "localhost"

    {
        "start": start,
        "stop": stop,
        "reset": reset,
        "status": status
    }[args.command](args)


if __name__ == "__main__":
    main()