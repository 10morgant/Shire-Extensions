#!/usr/bin/env python3
"""DANGER: delete (nearly) every object in a NetBox instance.

Usage:
    python3 scripts/netbox_delete_all.py --url https://netbox.example --yes
    python3 scripts/netbox_delete_all.py --dry-run

Discovers every endpoint under the dcim, ipam, circuits, tenancy, virtualization, vpn, wireless
and extras apps, then repeatedly deletes objects until nothing more can be removed (this
resolves dependency ordering without a hand-written list). Users, tokens, permissions,
config contexts' backing data sources and other system settings are left untouched.
Without --yes you must type the target URL to confirm.
"""

from __future__ import annotations

import argparse
import os
import sys

from netbox_test_data import BATCH, DEFAULT_URL, TOKEN_FILE, NetBox, NetBoxError, log, read_token

APPS = ["dcim", "ipam", "circuits", "tenancy", "virtualization", "vpn", "wireless", "extras"]
# extras endpoints that hold configuration/system data rather than inventory data
SKIP = {
    "extras/object-types", "extras/content-types", "extras/scripts", "extras/script-modules", "extras/jobs",
    "extras/object-changes", "extras/config-contexts", "extras/config-templates", "extras/configs",
    "extras/data-sources", "extras/data-files", "extras/saved-filters", "extras/dashboard",
    "extras/event-rules", "extras/webhooks", "extras/export-templates", "extras/custom-links",
    "extras/notifications", "extras/notification-groups", "extras/subscriptions", "extras/bookmarks",
    "extras/image-attachments", "extras/custom-field-choice-sets", "extras/custom-fields",
}


def discover(nb: NetBox) -> list[str]:
    paths = []
    for app in APPS:
        try:
            root = nb.request("GET", app)
        except NetBoxError:
            continue  # app not available in this NetBox version
        for name in root:
            path = f"{app}/{name}"
            if path not in SKIP:
                paths.append(path)
    return paths


def delete_path(nb: NetBox, path: str) -> tuple[int, int]:
    """Return (deleted, failed) for one endpoint."""
    try:
        objs = nb.list(path)
    except NetBoxError:
        return 0, 0  # read-only / non-listable endpoint
    deleted = failed = 0
    for i in range(0, len(objs), BATCH):
        chunk = objs[i:i + BATCH]
        try:
            nb.request("DELETE", path, [{"id": o["id"]} for o in chunk])
            deleted += len(chunk)
            continue
        except NetBoxError:
            pass
        for o in chunk:
            try:
                nb.request("DELETE", f"{path}/{o['id']}")
                deleted += 1
            except NetBoxError as e:
                if "404" in str(e):
                    deleted += 1
                else:
                    failed += 1
    return deleted, failed


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=os.environ.get("NETBOX_URL", DEFAULT_URL))
    ap.add_argument("--token", default=read_token(), help=f"API token (default: contents of {TOKEN_FILE})")
    ap.add_argument("--yes", action="store_true", help="skip the confirmation prompt")
    ap.add_argument("--dry-run", action="store_true", help="only count objects per endpoint")
    ap.add_argument("--max-passes", type=int, default=10)
    args = ap.parse_args()
    if not args.token:
        sys.exit(f"Provide a token via --token or {TOKEN_FILE}")
    if not args.url.startswith("http"):
        args.url = f"https://{args.url}"
    nb = NetBox(args.url, args.token)

    try:
        paths = discover(nb)
        if args.dry_run:
            for path in paths:
                try:
                    count = nb.request("GET", path, params={"limit": 1})["count"]
                except (NetBoxError, KeyError, TypeError):
                    continue
                if count:
                    log(f"{path}: {count}")
            return
        if not args.yes and input(f"This will DELETE ALL DATA on {args.url}. Type the URL to confirm: ").strip() != args.url:
            sys.exit("Aborted")

        for n in range(1, args.max_passes + 1):
            total = failed = 0
            for path in paths:
                d, f = delete_path(nb, path)
                total += d
                failed += f
                if d or f:
                    log(f"pass {n} {path}: deleted {d}, failed {f}")
            if not total:
                break
            if not failed:
                break
        if failed:
            log(f"Finished with {failed} objects that could not be deleted")
    except NetBoxError as e:
        sys.exit(f"ERROR: {e}")


if __name__ == "__main__":
    main()
