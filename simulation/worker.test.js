import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as drain } from "node:timers/promises";

test("SCALE-01 wait for the previous batch and preserve pending request order", async () => {
  const messages = [];
  globalThis.self = { postMessage: msg => messages.push(structuredClone(msg)) };
  try {
    await import("./worker.js");
    const post = data => self.onmessage({ data });
    const circuit = { schema: 1, revision: "stream", ground: "g", parts: [
      { id:"P", type:"pulse", p:"v", n:"g", frequency:"1 kHz", high:"5", low:"0" },
    ] };
    post({type:"load",document:circuit});
    post({type:"advance",targetNs:"35000000"});
    post({type:"advance",targetNs:"35500000"});
    await drain();
    assert.deepEqual(messages.map(m=>m.type), ["ready","samples"]);
    const edges = [];
    let acknowledged = 0;
    for (let i=0; i<4; ++i) {
      const batches = messages.filter(m=>m.type==="samples");
      assert.equal(batches.length,acknowledged+1);
      edges.push(...batches[acknowledged].frames);
      acknowledged++;
      post({type:"ack"});
      await drain();
    }
    assert.deepEqual(messages.filter(m=>m.type==="complete").map(m=>m.targetNs),
      ["35000000","35500000"]);
    assert.equal(edges.length,71);
    edges.forEach((f,i)=>assert.equal(f.atNs,String((i+1)*500000)));
  } finally {
    delete globalThis.self;
  }
});

test("CPU-01 worker orders two single steps and a RAM inspection behind each acknowledgement", async () => {
  const messages = [];
  globalThis.self = { postMessage: msg => messages.push(structuredClone(msg)) };
  try {
    await import("./worker.js?cpu");
    const post = data => self.onmessage({ data });
    const circuit = JSON.parse(readFileSync(new URL("./examples/accumulator.json",import.meta.url)));
    post({type:"load",document:circuit,options:{observe:{parts:["ACC"]}}});
    post({type:"step",id:"CLK"});
    post({type:"step",id:"CLK"});
    post({type:"read",id:"RAM",address:"0"});
    await drain();
    assert.equal(messages.at(-1).frames[0].parts.ACC.value,"0100");
    post({type:"ack"});
    await drain();
    assert.equal(messages.at(-1).frames[0].parts.ACC.value,"0101");
    post({type:"ack"});
    await drain();
    assert.deepEqual(messages.map(m=>m.type),["ready","samples","complete","samples","complete","memory"]);
    assert.equal(messages.at(-1).value,"0101");
    assert.equal(messages.at(-1).lastValidNs,"2000000");
  } finally {
    delete globalThis.self;
  }
});

test("SIM-04 pause at a batch boundary resumes on the next edge without losing a sample",async()=>{
  const messages=[];
  globalThis.self={postMessage:msg=>messages.push(structuredClone(msg))};
  try {
    await import("./worker.js?pause");
    const post=data=>self.onmessage({data});
    const circuit={schema:1,revision:"run",ground:"g",parts:[
      {id:"P",type:"pulse",p:"v",n:"g",frequency:"1 kHz",high:"5",low:"0"},
    ]};
    post({type:"load",document:circuit});
    post({type:"advance",targetNs:"50000000"});
    await drain();
    post({type:"ack",pause:true});
    await drain();
    assert.equal(messages.at(-1).targetNs,"16000000");
    post({type:"advance",targetNs:"16500000"});
    await drain();
    assert.deepEqual(messages.at(-1).frames.map(f=>f.atNs),["16500000"]);
    post({type:"ack"});
    await drain();
    assert.equal(messages.at(-1).targetNs,"16500000");
  } finally {delete globalThis.self;}
});
