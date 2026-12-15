// Exercise the actual LINE readiness check with local Worker requests only.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import worker from "../worker/index.js";
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const check=html.slice(html.indexOf("  async function lineSocialCheckStorage("),html.indexOf("  async function lineSocialOpenAccount("));
const origin="https://zzymumu.github.io";
for(const bound of [true,false]){
  let response;
  const fetch=async url=>{
    assert.equal(url,"https://1128hbd-line-ai.332128272.workers.dev/health");
    response=await worker.fetch(new Request(url,{headers:{Origin:origin}}),bound?{DB:{}}:{});
    return response.clone();
  };
  const ready=await runInNewContext("let lineSocialStorageReady;"+check+";lineSocialCheckStorage()",{fetch});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"),origin);
  const json=await response.json();
  assert.equal(json.service,"1128hbd-line-ai");
  assert.equal(json.socialStorageConfigured,bound);
  assert.equal(ready,bound);
  console.log("PASS LINE readiness, DB binding =",bound);
}
for(const [method,path,status] of [["POST","/health",404],["GET","/unknown",404],["OPTIONS","/health",204]]){
  const response=await worker.fetch(new Request("https://example.test"+path,{method,headers:{Origin:origin}}),{});
  assert.equal(response.status,status);
  console.log("PASS",method,path,status);
}
