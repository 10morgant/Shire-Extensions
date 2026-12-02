// // netbox.ts
// // Usage: NETBOX_URL=https://netbox.example.com NETBOX_TOKEN=xxxx bun run netbox.ts [q] [key=value ...]
// // Examples:
// //   bun run netbox.ts bilbo
// //   bun run netbox.ts bilbo status=active site=lab-1
// //   bun run netbox.ts name__ic=rack tag=test tag=gpu

// const baseUrl = (process.env.NETBOX_URL ?? "").replace(/\/+$/, "");
// const token = process.env.NETBOX_TOKEN ?? "";
// if (!baseUrl || !token) {
//   console.error("Set NETBOX_URL and NETBOX_TOKEN");
//   process.exit(1);
// }

// interface NetboxDevice {
//   id: number;
//   name: string | null;
//   display: string;
//   status: { value: string; label: string };
//   role?: { name: string; slug: string };
//   site?: { name: string; slug: string };
//   primary_ip4?: { address: string } | null;
//   serial?: string;
//   tags?: { name: string; slug: string }[];
//   url: string;
// }

// interface Page<T> {
//   count: number;
//   next: string | null;
//   previous: string | null;
//   results: T[];
// }

// async function nb<T>(url: string): Promise<T> {
//   const res = await fetch(url, {
//     headers: {
//       // v1 tokens use "Token <key>". NetBox 4.5+ v2 tokens use "Bearer nbt_<key>.<token>".
//       Authorization: token.startsWith("nbt_") ? `Bearer ${token}` : `Token ${token}`,
//       Accept: "application/json",
//     },
//   });
//   if (!res.ok) {
//     throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`);
//   }
//   return res.json() as Promise<T>;
// }

// async function searchDevices(filters: URLSearchParams): Promise<NetboxDevice[]> {
//   filters.set("limit", filters.get("limit") ?? "100");
//   let url: string | null = `${baseUrl}/api/dcim/devices/?${filters}`;
//   const devices: NetboxDevice[] = [];

//   // Follow the "next" links until all pages are fetched
//   while (url) {
//     const page: Page<NetboxDevice> = await nb(url);
//     devices.push(...page.results);
//     url = page.next;
//   }
//   return devices;
// }


// // First bare argument is a free-text search (q); key=value args are filters.
// // Repeat a key to pass multiple values, which NetBox treats as OR.
// const params = new URLSearchParams();
// for (const arg of process.argv.slice(2)) {
//   const eq = arg.indexOf("=");
//   if (eq === -1) params.set("q", arg);
//   else params.append(arg.slice(0, eq), arg.slice(eq + 1));
// }

// const devices = await searchDevices(params);
// console.log(`Found ${devices.length} device(s)\n`);
// console.table(
//   devices.map((d) => ({
//     id: d.id,
//     name: d.name ?? d.display,
//     status: d.status.value,
//     role: d.role?.name,
//     site: d.site?.name,
//     ip: d.primary_ip4?.address,
//     serial: d.serial,
//     tags: d.tags?.map((t) => t.slug).join(","),
//   })),
// );