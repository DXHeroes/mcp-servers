#!/usr/bin/env python3
"""Confine the standalone CRM check to the test network and label its resources for cleanup."""

import os
import subprocess
import sys

args = sys.argv[1:]
network = os.environ["MCP_SMOKE_NETWORK"]
label = ["--label", f"smoke={network}"]
if args[0] == "run":
    args[1:1] = [*label, "--network", network]
    if "-p" in args:
        i = args.index("-p")
        args[i : i + 2] = ["--network-alias", "target"]
elif args[:2] == ["volume", "create"]:
    args[2:2] = label
elif args[0] == "port":
    print("127.0.0.1:" + os.environ["MCP_SMOKE_PORT"])
    sys.exit(0)
sys.exit(
    subprocess.run(
        [os.environ["MCP_DOCKER"], *args], check=False, timeout=30
    ).returncode
)
