// Preload for DRV-67..: node --import tests/fixtures/mvp-no-network.mjs tools/mvp-driver.mjs ...
// Every way the driver process could reach the network (global fetch, net/tls sockets, http(s) requests, dns lookups) appends one line to the
// file named by NET_SPY_LOG and then throws, so a run that tries is both recorded and unable to succeed. Children the driver starts do not
// get this preload (their env is scrubbed), which is the point: it watches the driver's own process only.
import { appendFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";

const log = (what) => { try { appendFileSync(process.env.NET_SPY_LOG, `${what}\n`); } catch { /* the spy never hides a call by failing */ } };
const trip = (what) => () => { log(what); throw new Error("network is off in tests"); };
globalThis.fetch = trip("fetch");
net.Socket.prototype.connect = trip("net.connect");
net.connect = trip("net.connect");
net.createConnection = trip("net.createConnection");
tls.connect = trip("tls.connect");
http.request = trip("http.request");
http.get = trip("http.get");
https.request = trip("https.request");
https.get = trip("https.get");
dns.lookup = trip("dns.lookup");
dns.promises.lookup = trip("dns.promises.lookup");
