import assert from "node:assert/strict";
import test from "node:test";
import { canStartJobs, operatorAccess } from "../lib/operator.ts";

const host = "127.0.0.1:3000";
const auth = (text: string) => "Basic " + Buffer.from(text).toString("base64");

test("a configured operator password protects even loopback reads and writes", () => {
  const headers = new Headers({ host });
  assert.equal(operatorAccess(headers, ""), true);
  assert.equal(operatorAccess(headers, "test-password"), false);
  for (const candidate of ["", "operator:invalid", "visitor:test-password", "operator:test-passworD"]) {
    headers.set("authorization", auth(candidate));
    assert.equal(operatorAccess(headers, "test-password"), false);
  }
  headers.set("authorization", auth("operator:test-password"));
  assert.equal(operatorAccess(headers, "test-password"), true);
  headers.set("host", "example.invalid");
  assert.equal(operatorAccess(headers, ""), false);
  assert.equal(operatorAccess(headers, "test-password"), true);
});

test("only a same-origin operator POST from loopback can start jobs", (t) => {
  const prior = process.env.OPERATOR_TOKEN;
  t.after(() => {
    if (prior === undefined) delete process.env.OPERATOR_TOKEN;
    else process.env.OPERATOR_TOKEN = prior;
  });
  process.env.OPERATOR_TOKEN = "test-password";
  const request = (method: string, extra: Record<string, string> = {}) =>
    new Request("http://" + host + "/api/block", {
      method,
      headers: {
        host,
        origin: "http://" + host,
        authorization: auth("operator:test-password"),
        "x-dashboard": "start",
        ...extra,
      },
    });
  assert.equal(canStartJobs(request("POST")), true);
  assert.equal(canStartJobs(request("GET")), false);
  const rejected: Record<string, string>[] = [
    { origin: "https://other.invalid" },
    { authorization: "" },
    { "x-dashboard": "" },
    { host: "other.invalid", origin: "http://other.invalid" },
  ];
  for (const extra of rejected) assert.equal(canStartJobs(request("POST", extra)), false);
});
