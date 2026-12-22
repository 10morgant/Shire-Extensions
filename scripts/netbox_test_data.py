#!/usr/bin/env python3
"""Generate a comprehensive, randomised-but-reproducible set of test data in NetBox.

Usage:
    python3 scripts/netbox_test_data.py                # populate demo.netbox.dev
    python3 scripts/netbox_test_data.py --sites 4      # smaller data set
    python3 scripts/netbox_test_data.py --cleanup      # remove everything generated

Everything created is tagged `generated-test-data`, the run is idempotent
(re-running skips objects that already exist) and uses only the standard library.
Programmatic use: `generate_test_data(url, token, seed=42, sites=8)`.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import string
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from typing import Any

DEFAULT_URL = "https://demo.netbox.dev"
TAG_SLUG = "generated-test-data"
BATCH = 100
TOKEN_FILE = os.path.expanduser("~/.tool_creds/netbox_api")


def read_token() -> str | None:
    """API token from ~/.tool_creds/netbox_api, or None if the file is missing/empty."""
    try:
        with open(TOKEN_FILE) as f:
            return f.read().strip() or None
    except OSError:
        return None

# --------------------------------------------------------------------------- #
# Static catalogues the generator draws from
# --------------------------------------------------------------------------- #

REGIONS = {  # parent -> children
    "Middle-earth": ["Gondor", "Rohan", "The Shire"],
    "Westeros": ["The North", "The Reach"],
    "Discworld": ["Ankh-Morpork", "Lancre", "Klatch"],
}

# code, city, country-region, lat, lon, timezone
SITES = [
    ("MTH1", "Minas Tirith", "Gondor", 1.0, 2.0, "UTC"),
    ("OSG1", "Osgiliath", "Gondor", 1.7, 3.3, "UTC"),
    ("EDO1", "Edoras", "Rohan", 2.4, 4.6, "UTC"),
    ("HRN1", "Helm's Deep", "Rohan", 3.1, 5.9, "UTC"),
    ("HOB1", "Hobbiton", "The Shire", 3.8, 7.2, "UTC"),
    ("WNF1", "Winterfell", "The North", 4.5, 8.5, "UTC"),
    ("WHB1", "White Harbor", "The North", 5.2, 9.8, "UTC"),
    ("HGD1", "Highgarden", "The Reach", 5.9, 11.1, "UTC"),
    ("OLD1", "Oldtown", "The Reach", 6.6, 12.4, "UTC"),
    ("AMK1", "Ankh-Morpork", "Ankh-Morpork", 7.3, 13.7, "UTC"),
    ("LNC1", "Lancre Town", "Lancre", 8.0, 15.0, "UTC"),
    ("KLT1", "Al-Khali", "Klatch", 8.7, 16.3, "UTC"),
]

SITE_GROUPS = ["Datacenter", "Colocation", "Office", "Edge", "Lab"]
TENANT_GROUPS = ["Internal", "Customers", "Partners"]
TENANT_WORDS_A = ["Mithril", "Palantir", "Rivendell", "Dunharrow", "Beacon", "Valyrian", "Direwolf", "Lannisport",
                  "Brass Lantern", "Unseen", "Patrician", "Klatchian", "Glimmerwood", "Ramtop",
                  "Moonbridge", "Thistledown"]
TENANT_WORDS_B = ["Corp", "Industries", "Systems", "Networks", "Labs", "Holdings", "Logistics", "Media"]
RACK_ROLES = [("Network", "2196f3"), ("Compute", "4caf50"), ("Storage", "ff9800"), ("Management", "9c27b0")]
RACK_STATUSES = ["active"] * 8 + ["planned", "reserved"]

MANUFACTURERS = ["Durin Networks", "Mithrim Systems", "Gwaihir Networks", "Erebor Computing", "Khazad Hardware", "Rohirrim Micro", "Isengard Systems", "Barad Security",
                 "Helm Defence", "Ent Power", "Entwash Power", "Beacon Console", "Anduin Load", "Silmaril Storage", "Lorien Wireless"]

# role slug -> (name, colour, abbreviation, vm_role)
ROLES = {
    "core-router": ("Core Router", "f44336", "cr", False),
    "distribution-switch": ("Distribution Switch", "ff9800", "ds", False),
    "access-switch": ("Access Switch", "ffc107", "as", False),
    "firewall": ("Firewall", "e91e63", "fw", False),
    "load-balancer": ("Load Balancer", "9c27b0", "lb", False),
    "console-server": ("Console Server", "607d8b", "cs", False),
    "pdu": ("PDU", "795548", "pdu", False),
    "server": ("Server", "4caf50", "srv", True),
    "storage": ("Storage Array", "03a9f4", "sto", False),
    "wireless-ap": ("Wireless AP", "00bcd4", "ap", False),
    "virtual-machine": ("Virtual Machine", "8bc34a", "vm", True),
}

PLATFORMS = [  # name, manufacturer (or None)
    ("Durin OS", "Durin Networks"), ("Durin NX", "Durin Networks"), ("Mithrim OS", "Mithrim Systems"), ("Gwaihir EOS", "Gwaihir Networks"),
    ("Barad OS", "Barad Security"), ("Helm OS", "Helm Defence"), ("Elvish Linux 24", None), ("Hobbit Linux 9", None),
    ("Hyperion Hypervisor 8", None), ("Orc Server 2022", None), ("Dwarf Linux 12", None),
]
PLATFORMS_BY_ROLE = {
    "core-router": ["Mithrim OS", "Durin OS", "Gwaihir EOS"],
    "distribution-switch": ["Durin NX", "Gwaihir EOS"],
    "access-switch": ["Durin OS", "Mithrim OS"],
    "firewall": ["Barad OS", "Helm OS", "Mithrim OS"],
    "server": ["Elvish Linux 24", "Hobbit Linux 9", "Hyperion Hypervisor 8", "Orc Server 2022", "Dwarf Linux 12"],
}

PLATFORM_MFR = dict(PLATFORMS)

# Device types: manufacturer, model, u_height, role, data interfaces [(prefix, type, count)], psu count, console, mgmt
DEVICE_TYPES = [
    ("Durin Networks", "Delving 9300-48P", 1, "access-switch", [("GigabitEthernet1/0/", "1000base-t", 48), ("TenGigabitEthernet1/1/", "10gbase-x-sfpp", 4)], 2, True, True),
    ("Durin Networks", "Moria 93180", 1, "distribution-switch", [("Ethernet1/", "25gbase-x-sfp28", 48), ("Ethernet1/", "100gbase-x-qsfp28", 6)], 2, True, True),
    ("Durin Networks", "Beorn 1001-X", 1, "core-router", [("TenGigabitEthernet0/0/", "10gbase-x-sfpp", 6)], 2, True, True),
    ("Mithrim Systems", "MR204", 1, "core-router", [("et-0/0/", "100gbase-x-qsfp28", 4), ("xe-0/1/", "10gbase-x-sfpp", 8)], 2, True, True),
    ("Mithrim Systems", "EL4300-48T", 1, "access-switch", [("ge-0/0/", "1000base-t", 48), ("xe-0/2/", "10gbase-x-sfpp", 4)], 2, True, True),
    ("Mithrim Systems", "SG345", 1, "firewall", [("ge-0/0/", "1000base-t", 16)], 1, True, True),
    ("Gwaihir Networks", "G7050-48YC8", 1, "distribution-switch", [("Ethernet", "25gbase-x-sfp28", 48), ("Ethernet", "100gbase-x-qsfp28", 8)], 2, True, True),
    ("Gwaihir Networks", "G7280R", 2, "core-router", [("Ethernet", "100gbase-x-qsfp28", 32)], 2, True, True),
    ("Erebor Computing", "Forge F650", 1, "server", [("NIC", "25gbase-x-sfp28", 2), ("NIC", "1000base-t", 2)], 2, False, True),
    ("Erebor Computing", "Forge F750", 2, "server", [("NIC", "25gbase-x-sfp28", 4)], 2, False, True),
    ("Erebor Computing", "Forge F7525", 2, "server", [("NIC", "10gbase-x-sfpp", 4)], 2, False, True),
    ("Khazad Hardware", "Anvil A360 Gen1", 1, "server", [("NIC", "10gbase-x-sfpp", 4)], 2, False, True),
    ("Khazad Hardware", "Anvil A380 Gen1", 2, "server", [("NIC", "10gbase-x-sfpp", 4)], 2, False, True),
    ("Rohirrim Micro", "RM-6029-TRT", 2, "server", [("NIC", "10gbase-t", 4)], 2, False, True),
    ("Isengard Systems", "Orthanc S650", 2, "server", [("NIC", "25gbase-x-sfp28", 2)], 2, False, True),
    ("Barad Security", "BS-3220", 1, "firewall", [("ethernet1/", "1000base-t", 12), ("ethernet1/", "10gbase-x-sfpp", 8)], 2, True, True),
    ("Helm Defence", "Helmgate 200F", 1, "firewall", [("port", "1000base-t", 16), ("port", "10gbase-x-sfpp", 8)], 2, True, True),
    ("Anduin Load", "Anduin i5800", 1, "load-balancer", [("1.", "10gbase-x-sfpp", 8)], 2, True, True),
    ("Beacon Console", "BC8100-10G", 1, "console-server", [("net", "1000base-t", 2)], 1, False, True),
    ("Ent Power", "EP8959 Rack PDU", 1, "pdu", [], 1, False, True),
    ("Entwash Power", "Entwash PDU Metered", 1, "pdu", [], 1, False, True),
    ("Silmaril Storage", "SS8300", 4, "storage", [("e0", "25gbase-x-sfp28", 4)], 2, False, True),
    ("Lorien Wireless", "Lorien L6-Pro", 0, "wireless-ap", [("eth", "2.5gbase-t", 1)], 0, False, False),
]

# What goes in which kind of rack
NETWORK_RACK_ROLES = ["core-router", "core-router", "distribution-switch", "distribution-switch", "firewall",
                      "firewall", "load-balancer", "console-server"]
COMPUTE_RACK_ROLES = ["server"] * 7 + ["storage", "storage"]

DEVICE_STATUSES = ["active"] * 17 + ["planned", "staged", "offline", "decommissioning", "failed"]
VLANS = [(10, "Management", "management"), (20, "Servers", "production"), (30, "Storage", "storage"),
         (40, "DMZ", "dmz"), (50, "Guest-WiFi", "guest"), (100, "Voice", "voice")]
IPAM_ROLES = ["management", "production", "storage", "dmz", "guest", "voice"]
PROVIDERS = [("Beacon Transit", "AS64512"), ("Gondor Fibre", "AS64513"), ("Rohan Carrier", "AS64514"),
             ("Shire Telecom", "AS64515"), ("Westeros Backbone", "AS64516"), ("Discworld Link", "AS64517")]
CIRCUIT_TYPES = ["Internet Transit", "MPLS", "Dark Fibre", "Cross-Connect", "Wavelength"]
CLUSTER_TYPES = ["Hyperion Cluster", "Palantir VE", "Ent KVM", "Mithril Orchestrator"]
CLUSTER_GROUPS = ["Production", "Staging", "Development"]
CONTACT_GROUPS = ["Network Operations", "Datacenter Facilities", "Security", "Vendors"]
CONTACT_ROLES = ["Technical", "Administrative", "Emergency", "Billing"]
FIRST_NAMES = ["Alex", "Sam", "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Jamie", "Avery", "Quinn", "Robin",
               "Drew", "Charlie", "Kendall", "Reese", "Sasha"]
LAST_NAMES = ["Smith", "Jones", "Patel", "Nguyen", "Garcia", "Muller", "Rossi", "Tanaka", "Kowalski", "Okafor",
              "Larsen", "Silva", "Cohen", "Khan", "Dubois", "Murphy"]
VM_PURPOSES = ["web", "db", "app", "cache", "queue", "mon", "ci", "auth", "log", "dns"]

SECTION_DEPS = {
    "tags": [], "regions_and_groups": ["tags"], "tenants": ["tags"], "contacts": ["tags"],
    "sites_locations_racks": ["regions_and_groups", "tenants"], "power": ["sites_locations_racks"],
    "hardware_catalogue": ["tags"], "devices": ["sites_locations_racks", "hardware_catalogue"],
    "ipam": ["devices"], "cables": ["devices"], "circuits": ["sites_locations_racks"],
    "virtualization": ["sites_locations_racks", "hardware_catalogue", "tenants"],
    "contact_assignments": ["sites_locations_racks", "contacts"],
}
SECTIONS = list(SECTION_DEPS)

# Endpoints removed by --cleanup, children first.
CLEANUP_ORDER = [
    "dcim/cables", "ipam/ip-addresses", "virtualization/virtual-machines", "dcim/devices", "circuits/circuits",
    "dcim/power-feeds", "dcim/power-panels", "dcim/racks", "dcim/rack-roles", "ipam/prefixes", "ipam/vlans",
    "ipam/vlan-groups", "ipam/aggregates", "ipam/rirs", "ipam/vrfs", "ipam/roles", "virtualization/clusters",
    "virtualization/cluster-groups", "virtualization/cluster-types", "dcim/locations", "dcim/sites", "dcim/regions",
    "dcim/site-groups", "tenancy/contacts", "tenancy/contact-roles", "tenancy/contact-groups", "tenancy/tenants",
    "tenancy/tenant-groups", "circuits/provider-accounts", "circuits/providers", "circuits/circuit-types",
    "dcim/device-types", "dcim/platforms", "dcim/device-roles", "dcim/manufacturers", "extras/tags",
]


# --------------------------------------------------------------------------- #
# Minimal NetBox REST client
# --------------------------------------------------------------------------- #

class NetBoxError(RuntimeError):
    pass


class NetBox:
    def __init__(self, url: str, token: str):
        self.base = url.rstrip("/")
        scheme = "Bearer" if token.startswith("nbt_") else "Token"  # v2 tokens use Bearer
        self.headers = {"Authorization": f"{scheme} {token}", "Accept": "application/json",
                        "Content-Type": "application/json"}

    def request(self, method: str, path: str, body: Any = None, params: dict | None = None) -> Any:
        url = path if path.startswith("http") else f"{self.base}/api/{path.strip('/')}/"
        if params:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode(params, doseq=True)
        data = json.dumps(body).encode() if body is not None else None
        for attempt in range(5):
            req = urllib.request.Request(url, data=data, method=method, headers=self.headers)
            try:
                with urllib.request.urlopen(req, timeout=120) as resp:
                    raw = resp.read()
                    return json.loads(raw) if raw else None
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors="replace")
                if e.code in (429, 502, 503, 504) and attempt < 4:
                    time.sleep(2 ** attempt)
                    continue
                raise NetBoxError(f"{method} {url} -> {e.code}: {detail[:600]}") from None
            except urllib.error.URLError as e:
                if attempt < 4:
                    time.sleep(2 ** attempt)
                    continue
                raise NetBoxError(f"{method} {url} failed: {e.reason}") from None

    def list(self, path: str, **params: Any) -> list[dict]:
        out: list[dict] = []
        page = self.request("GET", path, params={"limit": 1000, **params})
        while page:
            out.extend(page["results"])
            page = self.request("GET", page["next"]) if page.get("next") else None
        return out

    def ensure(self, path: str, lookup: dict, data: dict, tagged: bool = True) -> dict:
        """Return the object matching `lookup`, creating it from `data` if missing."""
        found = self.request("GET", path, params={"limit": 1, **lookup})["results"]
        if found:
            return found[0]
        payload = {**lookup, **data}
        if tagged:
            payload.setdefault("tags", [{"slug": TAG_SLUG}])
        return self.request("POST", path, payload)

    def ensure_bulk(self, path: str, items: list[dict], key: tuple[str, ...]) -> int:
        """Create the items whose `key` fields are not already present on tagged objects."""
        if not items:
            return 0
        existing = {tuple(_norm(o.get(k)) for k in key) for o in self.list(path, tag=TAG_SLUG)}
        todo = []
        for item in items:
            item.setdefault("tags", [{"slug": TAG_SLUG}])
            if tuple(_norm(item.get(k)) for k in key) not in existing:
                todo.append(item)
        for i in range(0, len(todo), BATCH):
            chunk = todo[i:i + BATCH]
            try:
                self.request("POST", path, chunk)
            except NetBoxError:
                for item in chunk:  # fall back to one-by-one so a single bad object is reported precisely
                    self.request("POST", path, item)
        return len(todo)


def _norm(value: Any) -> Any:
    """Normalise nested API representations so created and fetched objects compare equal."""
    if isinstance(value, dict):
        return value.get("id", value.get("value"))
    return value


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def log(msg: str) -> None:
    print(msg, flush=True)


# --------------------------------------------------------------------------- #
# Generation steps
# --------------------------------------------------------------------------- #

class Generator:
    def __init__(self, nb: NetBox, seed: int, sites: int, racks_per_hall: int, halls: int):
        self.nb = nb
        self.seed = seed
        self.rng = random.Random(seed)
        self.site_specs = SITES[:max(1, min(sites, len(SITES)))]
        self.racks_per_hall = racks_per_hall
        self.halls = halls
        self.ids: dict[str, dict[str, int]] = defaultdict(dict)  # kind -> slug/name -> id

    # -- helpers
    def ref(self, kind: str, name: str) -> int:
        return self.ids[kind][name]

    def pick(self, seq):
        return self.rng.choice(seq)

    def serial(self) -> str:
        return "".join(self.rng.choices(string.ascii_uppercase + string.digits, k=10))

    # -- organisation / tenancy
    def tags(self) -> None:
        self.nb.ensure("extras/tags", {"slug": TAG_SLUG},
                       {"name": TAG_SLUG, "color": "9e9e9e", "description": "Created by netbox_test_data.py"},
                       tagged=False)
        log("tag ok")

    def regions_and_groups(self) -> None:
        for parent, children in REGIONS.items():
            p = self.nb.ensure("dcim/regions", {"slug": slugify(parent)}, {"name": parent})
            self.ids["region"][parent] = p["id"]
            for child in children:
                c = self.nb.ensure("dcim/regions", {"slug": slugify(child)}, {"name": child, "parent": p["id"]})
                self.ids["region"][child] = c["id"]
        for name in SITE_GROUPS:
            g = self.nb.ensure("dcim/site-groups", {"slug": slugify(name)}, {"name": name})
            self.ids["site_group"][name] = g["id"]
        log(f"regions={len(self.ids['region'])} site groups={len(SITE_GROUPS)}")

    def tenants(self) -> None:
        for name in TENANT_GROUPS:
            g = self.nb.ensure("tenancy/tenant-groups", {"slug": slugify(name)}, {"name": name})
            self.ids["tenant_group"][name] = g["id"]
        names = {f"{a} {b}" for a in TENANT_WORDS_A for b in TENANT_WORDS_B}
        for name in self.rng.sample(sorted(names), 12):
            group = self.pick(TENANT_GROUPS)
            t = self.nb.ensure("tenancy/tenants", {"slug": slugify(name)},
                               {"name": name, "group": self.ref("tenant_group", group),
                                "description": f"{group} tenant (generated)"})
            self.ids["tenant"][name] = t["id"]
        log(f"tenants={len(self.ids['tenant'])}")

    def contacts(self) -> None:
        for name in CONTACT_GROUPS:
            g = self.nb.ensure("tenancy/contact-groups", {"slug": slugify(name)}, {"name": name})
            self.ids["contact_group"][name] = g["id"]
        for name in CONTACT_ROLES:
            r = self.nb.ensure("tenancy/contact-roles", {"slug": slugify(name)}, {"name": name})
            self.ids["contact_role"][name] = r["id"]
        for i in range(10):
            name = f"{FIRST_NAMES[i % len(FIRST_NAMES)]} {self.pick(LAST_NAMES)}"
            slug = slugify(name)
            c = self.nb.ensure("tenancy/contacts", {"name": name},
                               {"group": self.ref("contact_group", self.pick(CONTACT_GROUPS)),
                                "email": f"{slug}@example.net", "phone": f"+1-555-01{i:02d}",
                                "title": self.pick(["Engineer", "Manager", "Technician", "Architect"])})
            self.ids["contact"][name] = c["id"]
        log(f"contacts={len(self.ids['contact'])}")

    # -- sites / locations / racks
    def sites_locations_racks(self) -> None:
        nb = self.nb
        tenants = list(self.ids["tenant"].values())
        for code, city, region, lat, lon, tz in self.site_specs:
            site = nb.ensure("dcim/sites", {"slug": slugify(f"{code}-{city}")}, {
                "name": f"{code} {city}", "status": self.pick(["active"] * 6 + ["planned", "staging"]),
                "region": self.ref("region", region), "group": self.ref("site_group", self.pick(SITE_GROUPS)),
                "tenant": self.pick(tenants), "facility": f"{city} Facility {self.rng.randint(1, 9)}",
                "time_zone": tz, "latitude": round(lat + self.rng.uniform(-0.05, 0.05), 6),
                "longitude": round(lon + self.rng.uniform(-0.05, 0.05), 6),
                "physical_address": f"{self.rng.randint(1, 400)} Datacentre Way, {city}",
                "description": f"Generated site in {city}"})
            self.ids["site"][code] = site["id"]
        for name, colour in RACK_ROLES:
            r = nb.ensure("dcim/rack-roles", {"slug": slugify(name)}, {"name": name, "color": colour})
            self.ids["rack_role"][name] = r["id"]
        log(f"sites={len(self.ids['site'])}")

        self.racks: list[dict] = []  # site code, rack id, u_height, kind, tenant
        tenants_by_rack = tenants
        for code, city, *_ in self.site_specs:
            site_id = self.ref("site", code)
            for h in range(self.halls):
                hall = f"Hall {chr(65 + h)}"
                loc = nb.ensure("dcim/locations", {"slug": slugify(f"{code}-{hall}")}, {
                    "name": hall, "site": site_id, "status": "active", "tenant": self.pick(tenants),
                    "description": f"{hall} at {city}"})
                # a child cage so locations are hierarchical
                cage = nb.ensure("dcim/locations", {"slug": slugify(f"{code}-{hall}-cage-1")}, {
                    "name": "Cage 1", "site": site_id, "parent": loc["id"], "status": "active"})
                for r in range(self.racks_per_hall):
                    network = h == 0 and r == 0
                    kind = "Network" if network else self.pick(["Compute"] * 4 + ["Storage", "Management"])
                    target = cage if (r == self.racks_per_hall - 1 and self.racks_per_hall > 1) else loc
                    name = f"{code}-{chr(65 + h)}{r + 1:02d}"
                    u = self.pick([42, 42, 42, 45, 48])
                    rack = nb.ensure("dcim/racks", {"name": name, "site_id": site_id}, {
                        "site": site_id, "location": target["id"], "status": self.pick(RACK_STATUSES),
                        "role": self.ref("rack_role", kind), "tenant": self.pick(tenants_by_rack),
                        "facility_id": f"{code}-{chr(65 + h)}{r + 1:02d}", "u_height": u, "width": 19,
                        "form_factor": "4-post-cabinet", "serial": self.serial(),
                        "asset_tag": f"RK-{code}-{chr(65 + h)}{r + 1:02d}", "starting_unit": 1,
                        "description": f"{kind} rack"})
                    self.racks.append({"site": code, "id": rack["id"], "u": rack["u_height"], "kind": kind,
                                       "name": name, "location": target["id"], "tenant": rack.get("tenant")})
        log(f"racks={len(self.racks)}")

    def power(self) -> None:
        by_site = defaultdict(list)
        for rack in self.racks:
            by_site[rack["site"]].append(rack)
        feeds = []
        for code, racks in by_site.items():
            site_id = self.ref("site", code)
            for pn in ("A", "B"):
                panel = self.nb.ensure("dcim/power-panels", {"name": f"{code}-PP-{pn}", "site_id": site_id},
                                       {"site": site_id, "location": racks[0]["location"]})
                for rack in racks:
                    feeds.append({"power_panel": panel["id"], "rack": rack["id"],
                                  "name": f"{rack['name']}-FEED-{pn}", "status": "active",
                                  "type": "primary" if pn == "A" else "redundant", "supply": "ac",
                                  "phase": "three-phase", "voltage": 230, "amperage": self.pick([16, 32, 32, 63]),
                                  "max_utilization": 80})
        n = self.nb.ensure_bulk("dcim/power-feeds", feeds, ("name",))
        log(f"power feeds created={n}")

    # -- hardware catalogue
    def hardware_catalogue(self) -> None:
        nb = self.nb
        for name in MANUFACTURERS:
            m = nb.ensure("dcim/manufacturers", {"slug": slugify(name)}, {"name": name})
            self.ids["manufacturer"][name] = m["id"]
        for slug, (name, colour, _abbr, vm_role) in ROLES.items():
            r = nb.ensure("dcim/device-roles", {"slug": slug}, {"name": name, "color": colour, "vm_role": vm_role})
            self.ids["role"][slug] = r["id"]
        for name, mfr in PLATFORMS:
            data = {"name": name}
            if mfr:
                data["manufacturer"] = self.ref("manufacturer", mfr)
            p = nb.ensure("dcim/platforms", {"slug": slugify(name)}, data)
            self.ids["platform"][name] = p["id"]

        self.type_specs: dict[int, dict] = {}
        for mfr, model, u, role, ifaces, psus, console, mgmt in DEVICE_TYPES:
            slug = slugify(f"{mfr}-{model}")
            existing = nb.request("GET", "dcim/device-types", params={"slug": slug})["results"]
            dt = existing[0] if existing else nb.request("POST", "dcim/device-types", {
                "manufacturer": self.ref("manufacturer", mfr), "model": model, "slug": slug, "u_height": u,
                "is_full_depth": u > 0, "airflow": "front-to-rear" if u else "passive",
                "part_number": "".join(self.rng.choices(string.ascii_uppercase + string.digits, k=8)),
                "tags": [{"slug": TAG_SLUG}]})
            if not existing or not nb.request("GET", "dcim/interface-templates",
                                              params={"devicetype_id": dt["id"], "limit": 1})["results"]:
                self._templates(dt["id"], ifaces, psus, console, mgmt)
            self.type_specs[dt["id"]] = {"role": role, "u": u, "id": dt["id"], "mgmt": mgmt, "model": model, "mfr": mfr}
        log(f"device types={len(self.type_specs)}")

    def _templates(self, dt: int, ifaces, psus: int, console: bool, mgmt: bool) -> None:
        nb = self.nb
        items = []
        if mgmt:
            items.append({"device_type": dt, "name": "mgmt0", "type": "1000base-t", "mgmt_only": True})
        counters: dict[str, int] = defaultdict(int)  # keeps names unique when a prefix is reused for another speed
        for prefix, itype, count in ifaces:
            for _ in range(count):
                counters[prefix] += 1
                items.append({"device_type": dt, "name": f"{prefix}{counters[prefix]}", "type": itype})
        if items:
            nb.request("POST", "dcim/interface-templates", items)
        if psus:
            nb.request("POST", "dcim/power-port-templates", [
                {"device_type": dt, "name": f"PSU{i + 1}", "type": "iec-60320-c14", "maximum_draw": 750,
                 "allocated_draw": 400} for i in range(psus)])
        if console:
            nb.request("POST", "dcim/console-port-templates", [{"device_type": dt, "name": "console", "type": "rj-45"}])

    # -- devices
    def devices(self) -> None:
        by_role: dict[str, list[dict]] = defaultdict(list)
        for spec in self.type_specs.values():
            by_role[spec["role"]].append(spec)
        counters: dict[tuple[str, str], int] = defaultdict(int)
        tenants = list(self.ids["tenant"].values())
        items: list[dict] = []

        def make(site: str, spec: dict, rack: dict | None, position: int | None) -> dict:
            role = spec["role"]
            abbr = ROLES[role][2]
            counters[(site, abbr)] += 1
            n = counters[(site, abbr)]
            name = f"{site.lower()}-{abbr}{n:02d}"
            data: dict[str, Any] = {
                "name": name, "device_type": spec["id"], "role": self.ref("role", role),
                "site": self.ref("site", site), "status": self.pick(DEVICE_STATUSES), "serial": self.serial(),
                "asset_tag": f"AT-{site}-{abbr.upper()}{n:03d}",
                "tenant": rack["tenant"]["id"] if rack and rack.get("tenant") and self.rng.random() < 0.7
                else (self.pick(tenants) if self.rng.random() < 0.3 else None),
                "description": f"Generated {ROLES[role][0]}",
            }
            if role in PLATFORMS_BY_ROLE:
                # platforms restricted to a manufacturer only fit that manufacturer's device types
                ok = [p for p in PLATFORMS_BY_ROLE[role] if PLATFORM_MFR.get(p) in (None, spec["mfr"])]
                if ok:
                    data["platform"] = self.ref("platform", self.pick(ok))
            if rack:
                data.update({"rack": rack["id"], "location": rack["location"], "face": "front"})
                if position:
                    data["position"] = position
            return data

        for rack in self.racks:
            roles = NETWORK_RACK_ROLES if rack["kind"] == "Network" else (
                ["storage"] * 6 if rack["kind"] == "Storage" else COMPUTE_RACK_ROLES)
            top = rack["u"]
            if rack["kind"] not in ("Network", "Management"):  # top-of-rack switch + PDUs
                spec = self.pick(by_role["access-switch"])
                top -= spec["u"]
                items.append(make(rack["site"], spec, rack, top + 1))
            if rack["kind"] == "Management":
                roles = ["console-server", "server", "server", "firewall"]
            pos = 1
            target_fill = int(rack["u"] * self.rng.uniform(0.55, 0.9))
            used = 0
            while used < target_fill:
                spec = self.pick(by_role[self.pick(roles)])
                if pos + spec["u"] - 1 > top:
                    break
                items.append(make(rack["site"], spec, rack, pos))
                pos += spec["u"] + self.rng.choice([0, 0, 0, 1])
                used += spec["u"]
            if rack["kind"] != "Management":
                for pdu in by_role["pdu"][:1]:
                    if pos + pdu["u"] - 1 <= top:
                        items.append(make(rack["site"], pdu, rack, pos))
        # wireless APs: unracked, at site level
        for code, *_ in self.site_specs:
            for _ in range(self.rng.randint(3, 6)):
                items.append(make(code, by_role["wireless-ap"][0], None, None))

        for item in items:
            if item.get("tenant") is None:
                item.pop("tenant", None)
        n = self.nb.ensure_bulk("dcim/devices", items, ("name", "site"))
        log(f"devices planned={len(items)} created={n}")
        self.device_objs = sorted(self.nb.list("dcim/devices", tag=TAG_SLUG), key=lambda d: (d["site"]["id"], d["name"]))

    # -- IPAM
    def ipam(self) -> None:
        nb = self.nb
        for name in IPAM_ROLES:
            r = nb.ensure("ipam/roles", {"slug": name}, {"name": name.title()})
            self.ids["ipam_role"][name] = r["id"]
        rir = nb.ensure("ipam/rirs", {"slug": "rfc-1918"}, {"name": "RFC 1918", "is_private": True})
        for pfx in ("10.0.0.0/8",):
            nb.ensure("ipam/aggregates", {"prefix": pfx}, {"rir": rir["id"], "description": "Generated aggregate"})
        for name in ("Mithlond", "Bree", "Dale"):
            v = nb.ensure("ipam/vrfs", {"name": name}, {"rd": f"65000:{100 + len(self.ids['vrf'])}",
                                                        "enforce_unique": False})
            self.ids["vrf"][name] = v["id"]

        mgmt_vrf = self.ref("vrf", "Mithlond")
        site_ids = {c: self.ref("site", c) for c, *_ in self.site_specs}
        vlan_ids: dict[tuple[str, int], int] = {}
        prefixes = []
        for si, (code, *_rest) in enumerate(self.site_specs):
            sid = site_ids[code]
            group = nb.ensure("ipam/vlan-groups", {"slug": slugify(f"{code}-vlans")}, {
                "name": f"{code} VLANs", "scope_type": "dcim.site", "scope_id": sid, "min_vid": 1, "max_vid": 4094})
            vlans = [{"vid": vid, "name": f"{code}-{name}", "status": "active", "site": sid, "group": group["id"],
                      "role": self.ref("ipam_role", role)} for vid, name, role in VLANS]
            nb.ensure_bulk("ipam/vlans", vlans, ("vid", "group"))
            for v in nb.list("ipam/vlans", group_id=group["id"]):
                vlan_ids[(code, v["vid"])] = v["id"]
            base = 10 + si
            prefixes.append({"prefix": f"10.{base}.0.0/16", "status": "container", "scope_type": "dcim.site",
                             "scope_id": sid})
            prefixes.append({"prefix": f"fd00:{base:x}::/48", "status": "container", "scope_type": "dcim.site",
                             "scope_id": sid})
            for vid, name, role in VLANS:
                prefixes.append({"prefix": f"10.{base}.{vid}.0/24", "status": "active", "scope_type": "dcim.site",
                                 "scope_id": sid, "vlan": vlan_ids[(code, vid)],
                                 "role": self.ref("ipam_role", role), "is_pool": False,
                                 **({"vrf": mgmt_vrf} if vid == 10 else {})})
            prefixes.append({"prefix": f"fd00:{base:x}:{10:x}::/64", "status": "active", "scope_type": "dcim.site",
                             "scope_id": sid, "vlan": vlan_ids[(code, 10)], "vrf": mgmt_vrf})
        n = nb.ensure_bulk("ipam/prefixes", prefixes, ("prefix", "vrf"))
        log(f"prefixes created={n}")

        # management addresses on every device
        site_code_by_id = {v: k for k, v in site_ids.items()}
        ifaces: dict[int, dict] = {}
        for code, sid in site_ids.items():
            for i in nb.list("dcim/interfaces", site_id=sid):
                cur = ifaces.get(i["device"]["id"])
                if cur is None or (i["mgmt_only"] and not cur["mgmt_only"]):
                    ifaces[i["device"]["id"]] = i
        self.ifaces_by_device = ifaces
        ips = []
        counters: dict[str, int] = defaultdict(int)
        for d in self.device_objs:
            iface = ifaces.get(d["id"])
            code = site_code_by_id.get(d["site"]["id"])
            if not iface or not code:
                continue
            counters[code] += 1
            n = counters[code] + 10
            base = 10 + [c for c, *_ in self.site_specs].index(code)
            dns = f"{d['name']}.{code.lower()}.example.net"
            common = {"status": "active", "assigned_object_type": "dcim.interface", "assigned_object_id": iface["id"],
                      "vrf": mgmt_vrf, "dns_name": dns}
            ips.append({**common, "address": f"10.{base}.10.{n}/24"})
            ips.append({**common, "address": f"fd00:{base:x}:{10:x}::{n:x}/64"})
        n = nb.ensure_bulk("ipam/ip-addresses", ips, ("address", "vrf"))
        log(f"mgmt IPs created={n}")

        # set primary IPs
        by_iface: dict[int, list[dict]] = defaultdict(list)
        for ip in nb.list("ipam/ip-addresses", tag=TAG_SLUG, vrf_id=mgmt_vrf):
            if ip.get("assigned_object_id"):
                by_iface[ip["assigned_object_id"]].append(ip)
        patches = []
        for d in self.device_objs:
            iface = ifaces.get(d["id"])
            if not iface or d.get("primary_ip4"):
                continue
            patch = {"id": d["id"]}
            for ip in by_iface.get(iface["id"], []):
                patch["primary_ip4" if ip["family"]["value"] == 4 else "primary_ip6"] = ip["id"]
            if len(patch) > 1:
                patches.append(patch)
        for i in range(0, len(patches), BATCH):
            nb.request("PATCH", "dcim/devices", patches[i:i + BATCH])
        log(f"primary IPs set on {len(patches)} devices")
        self.vlan_ids = vlan_ids

    # -- cabling
    def cables(self) -> None:
        nb = self.nb
        by_rack: dict[int, list[dict]] = defaultdict(list)
        for d in self.device_objs:
            if d.get("rack"):
                by_rack[d["rack"]["id"]].append(d)
        device_ids = {d["id"] for d in self.device_objs}
        ports: dict[int, list[dict]] = defaultdict(list)
        for code, *_ in self.site_specs:
            for i in nb.list("dcim/interfaces", site_id=self.ref("site", code), mgmt_only="false", cabled="false"):
                if i["device"]["id"] in device_ids and not i["mgmt_only"]:
                    ports[i["device"]["id"]].append(i)
        for v in ports.values():
            v.sort(key=lambda i: i["id"])

        cables = []
        for devs in by_rack.values():
            switches = [d for d in devs if d["role"]["slug"] == "access-switch"]
            servers = [d for d in devs if d["role"]["slug"] in ("server", "storage")]
            if not switches:
                continue
            sw = switches[0]
            sw_ports = iter(ports[sw["id"]])
            for srv in servers:
                for nic in ports[srv["id"]][:2]:
                    sp = next(sw_ports, None)
                    if sp is None:
                        break
                    cables.append({
                        "a_terminations": [{"object_type": "dcim.interface", "object_id": sp["id"]}],
                        "b_terminations": [{"object_type": "dcim.interface", "object_id": nic["id"]}],
                        "type": self.pick(["cat6", "cat6a", "dac-passive"]), "status": "connected",
                        "label": f"{sw['name']}:{sp['name']}-{srv['name']}:{nic['name']}", "color": "2196f3",
                        "length": self.rng.randint(1, 5), "length_unit": "m"})
        n = nb.ensure_bulk("dcim/cables", cables, ("label",))
        log(f"cables planned={len(cables)} created={n}")

    # -- circuits
    def circuits(self) -> None:
        nb = self.nb
        provider_ids, account_ids = [], {}
        for name, asn in PROVIDERS:
            p = nb.ensure("circuits/providers", {"slug": slugify(name)}, {"name": name, "description": asn})
            provider_ids.append(p["id"])
            a = nb.ensure("circuits/provider-accounts", {"provider_id": p["id"], "account": f"{name[:3].upper()}-1001"},
                          {"provider": p["id"], "name": f"{name} main account"})
            account_ids[p["id"]] = a["id"]
        types = {n: nb.ensure("circuits/circuit-types", {"slug": slugify(n)}, {"name": n})["id"]
                 for n in CIRCUIT_TYPES}
        count = 0
        for code, *_ in self.site_specs:
            for i in range(2):
                pid = self.pick(provider_ids)
                cid = f"{code}-CKT-{i + 1:03d}-{self.rng.randint(1000, 9999)}"
                existing = nb.request("GET", "circuits/circuits", params={"cid__ic": f"{code}-CKT-{i + 1:03d}",
                                                                         "tag": TAG_SLUG})["results"]
                if existing:
                    continue
                ckt = nb.request("POST", "circuits/circuits", {
                    "cid": cid, "provider": pid, "provider_account": account_ids[pid],
                    "type": types[self.pick(CIRCUIT_TYPES)], "status": "active", "commit_rate": 10000,
                    "description": f"{'Primary' if i == 0 else 'Secondary'} circuit for {code}",
                    "tags": [{"slug": TAG_SLUG}]})
                nb.request("POST", "circuits/circuit-terminations", {
                    "circuit": ckt["id"], "term_side": "A", "termination_type": "dcim.site",
                    "termination_id": self.ref("site", code), "port_speed": 10000000, "upstream_speed": 10000000})
                count += 1
        log(f"circuits created={count}")

    # -- virtualisation
    def virtualization(self) -> None:
        nb = self.nb
        ctypes = {n: nb.ensure("virtualization/cluster-types", {"slug": slugify(n)}, {"name": n})["id"]
                  for n in CLUSTER_TYPES}
        groups = {n: nb.ensure("virtualization/cluster-groups", {"slug": slugify(n)}, {"name": n})["id"]
                  for n in CLUSTER_GROUPS}
        tenants = list(self.ids["tenant"].values())
        vms, mgmt_vrf = [], None
        clusters = {}
        for code, *_ in self.site_specs:
            sid = self.ref("site", code)
            c = nb.ensure("virtualization/clusters", {"name": f"{code}-cluster-01"}, {
                "type": ctypes[self.pick(CLUSTER_TYPES)], "group": groups[self.pick(CLUSTER_GROUPS)],
                "status": "active", "scope_type": "dcim.site", "scope_id": sid, "tenant": self.pick(tenants)})
            clusters[code] = c["id"]
            for i in range(self.rng.randint(4, 8)):
                vms.append({
                    "name": f"{code.lower()}-{self.pick(VM_PURPOSES)}{i + 1:02d}", "cluster": c["id"],
                    "status": self.pick(["active"] * 6 + ["offline", "staged", "decommissioning"]),
                    "role": self.ref("role", "virtual-machine"), "tenant": self.pick(tenants),
                    "platform": self.ref("platform", self.pick(PLATFORMS_BY_ROLE["server"])),
                    "vcpus": self.pick([1, 2, 4, 8, 16]), "memory": self.pick([2048, 4096, 8192, 16384, 32768]),
                    "disk": self.pick([20000, 50000, 100000, 250000])})
        n = nb.ensure_bulk("virtualization/virtual-machines", vms, ("name", "cluster"))
        log(f"VMs created={n}")

        vm_objs = sorted(nb.list("virtualization/virtual-machines", tag=TAG_SLUG), key=lambda v: v["name"])
        vm_ifaces = [{"virtual_machine": v["id"], "name": "eth0", "enabled": True} for v in vm_objs]
        nb.ensure_bulk("virtualization/interfaces", vm_ifaces, ("name", "virtual_machine"))
        iface_by_vm = {i["virtual_machine"]["id"]: i["id"] for i in nb.list("virtualization/interfaces")
                       if i["virtual_machine"]["id"] in {v["id"] for v in vm_objs}}
        codes = [c for c, *_ in self.site_specs]
        ips, counters = [], defaultdict(int)
        for v in vm_objs:
            code = v["name"].split("-")[0].upper()
            if code not in codes or v["id"] not in iface_by_vm:
                continue
            counters[code] += 1
            base = 10 + codes.index(code)
            ips.append({"address": f"10.{base}.20.{counters[code] + 10}/24", "status": "active",
                        "dns_name": f"{v['name']}.{code.lower()}.example.net",
                        "assigned_object_type": "virtualization.vminterface", "assigned_object_id": iface_by_vm[v["id"]]})
        nb.ensure_bulk("ipam/ip-addresses", ips, ("address", "vrf"))
        by_iface = {ip["assigned_object_id"]: ip["id"] for ip in nb.list("ipam/ip-addresses", tag=TAG_SLUG)
                    if ip.get("assigned_object_type") == "virtualization.vminterface"}
        patches = [{"id": v["id"], "primary_ip4": by_iface[iface_by_vm[v["id"]]]}
                   for v in vm_objs if not v.get("primary_ip4") and iface_by_vm.get(v["id"]) in by_iface]
        for i in range(0, len(patches), BATCH):
            nb.request("PATCH", "virtualization/virtual-machines", patches[i:i + BATCH])
        log(f"VM IPs/primary set on {len(patches)} VMs")

    def contact_assignments(self) -> None:
        contacts = list(self.ids["contact"].values())
        roles = list(self.ids["contact_role"].values())
        done = {(a["object_type"], a["object_id"], a["contact"]["id"])
                for a in self.nb.list("tenancy/contact-assignments")}
        # object type -> (ids, how many contacts each gets)
        targets = {
            "dcim.site": ([self.ref("site", code) for code, *_ in self.site_specs], (3, 5)),
            "tenancy.tenant": (list(self.ids["tenant"].values()), (1, 3)),
            "dcim.location": ([o["id"] for o in self.nb.list("dcim/locations")
                               if TAG_SLUG in [t["slug"] for t in o.get("tags", [])]], (1, 3)),
            "dcim.rack": ([o["id"] for o in self.nb.list("dcim/racks", tag=TAG_SLUG)], (1, 2)),
        }
        items = []
        for otype, (ids, (lo, hi)) in targets.items():
            for oid in ids:
                for c in self.rng.sample(contacts, min(len(contacts), self.rng.randint(lo, hi))):
                    if (otype, oid, c) not in done:
                        items.append({"object_type": otype, "object_id": oid, "contact": c,
                                      "role": self.pick(roles),
                                      "priority": self.pick(["primary", "secondary", "tertiary", "inactive"])})
        for i in range(0, len(items), BATCH):
            self.nb.request("POST", "tenancy/contact-assignments", items[i:i + BATCH])
        log(f"contact assignments created={len(items)}")

    def run(self, only: list[str] | None = None, skip: list[str] | None = None) -> None:
        """Run the selected sections. Dependencies of a selected section are always (idempotently) run
        too, because later steps need the ids of earlier objects."""
        selected = [x for x in (only or SECTIONS) if x not in (skip or [])]
        needed: set[str] = set()

        def add(name: str) -> None:
            if name not in needed:
                needed.add(name)
                for dep in SECTION_DEPS[name]:
                    add(dep)

        for name in selected:
            add(name)
        for name in SECTIONS:
            if name in needed:
                if name not in selected:
                    log(f"[{name}] (dependency, no-op if already present)")
                self.rng = random.Random(f"{self.seed}-{name}")  # per-section stream: skipping sections can't change others
                getattr(self, name)()


def generate_test_data(url: str = DEFAULT_URL, token: str | None = None, seed: int = 42, sites: int = 8,
                       racks_per_hall: int = 3, halls: int = 2, only: list[str] | None = None,
                       skip: list[str] | None = None) -> None:
    """Populate NetBox with sites, locations, racks, tenants, manufacturers, device types, devices, IPAM,
    cabling, circuits, virtualisation and contacts. Safe to re-run."""
    token = token or read_token()
    if not token:
        raise SystemExit(f"Provide a token via the `token` argument or {TOKEN_FILE}")
    nb = NetBox(url, token)
    status = nb.request("GET", "status")
    log(f"Connected to {url} (NetBox {status.get('netbox-version')})")
    Generator(nb, seed, sites, racks_per_hall, halls).run(only, skip)
    log("Done.")


def cleanup_test_data(url: str = DEFAULT_URL, token: str | None = None) -> None:
    """Delete every object carrying the generated-test-data tag."""
    token = token or read_token()
    if not token:
        raise SystemExit(f"Provide a token via the `token` argument or {TOKEN_FILE}")
    nb = NetBox(url, token)
    for path in CLEANUP_ORDER:
        params = {"slug": TAG_SLUG} if path == "extras/tags" else {"tag": TAG_SLUG}
        objs = nb.list(path, **params)
        removed = 0
        for i in range(0, len(objs), BATCH):
            chunk = [{"id": o["id"]} for o in objs[i:i + BATCH]]
            try:
                nb.request("DELETE", path, chunk)
                removed += len(chunk)
            except NetBoxError:
                for o in chunk:
                    try:
                        nb.request("DELETE", f"{path}/{o['id']}")
                        removed += 1
                    except NetBoxError as e:
                        if "404" not in str(e):
                            log(f"  could not delete {path}/{o['id']}: {str(e)[:160]}")
        if objs:
            log(f"{path}: removed {removed}/{len(objs)}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=os.environ.get("NETBOX_URL", DEFAULT_URL))
    ap.add_argument("--token", default=read_token(), help=f"API token (default: contents of {TOKEN_FILE})")
    ap.add_argument("--seed", type=int, default=42, help="random seed (same seed -> same data)")
    ap.add_argument("--sites", type=int, default=8, help=f"number of sites (max {len(SITES)})")
    ap.add_argument("--halls", type=int, default=2, help="locations (halls) per site")
    ap.add_argument("--racks-per-hall", type=int, default=3)
    ap.add_argument("--only", nargs="+", choices=SECTIONS, metavar="SECTION",
                    help="run only these sections (plus their dependencies): " + ", ".join(SECTIONS))
    ap.add_argument("--skip", nargs="+", choices=SECTIONS, metavar="SECTION", help="sections to skip")
    ap.add_argument("--cleanup", action="store_true", help="delete all generated data instead of creating it")
    args = ap.parse_args()
    if not args.url.startswith("http"):
        args.url = f"https://{args.url}"
    try:
        if args.cleanup:
            cleanup_test_data(args.url, args.token)
        else:
            generate_test_data(args.url, args.token, args.seed, args.sites, args.racks_per_hall, args.halls,
                               args.only, args.skip)
    except NetBoxError as e:
        sys.exit(f"ERROR: {e}")


if __name__ == "__main__":
    main()
