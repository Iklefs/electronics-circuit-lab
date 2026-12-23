// Run 30 minutes of wall time and circuit time. Pass a shorter integer
// duration (seconds) for smoke tests only, never for the memory verdict.
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {createSimulation} from "./index.js";
import {Trace} from "../workbench/trace.js";

const seconds=Number(process.argv[2]??1800);
assert.ok(Number.isSafeInteger(seconds) && seconds>0);
const parts=[
  {id:"s",type:"dc",p:"v",n:"g",value:"5 V"},
  {id:"p",type:"pulse",p:"in",n:"g",high:"5 V",low:"0 V",frequency:"0.05 Hz"},
  {id:"inv",type:"not",inputs:["in"],out:"invOut",vcc:"v",gnd:"g"},
  {id:"buf",type:"not",inputs:["invOut"],out:"drive",vcc:"v",gnd:"g"},
];
for(let i=0;i<249;i++) {
  parts.push(
    {id:"r"+i,type:"resistor",p:"in",n:"cap"+i,value:"100 kΩ"},
    {id:"c"+i,type:"capacitor",p:"cap"+i,n:"g",value:"500 µF"},
    {id:"load"+i,type:"resistor",p:i?"in":"drive",n:"led"+i,value:"1 kΩ"},
    {id:"d"+i,type:"led",p:"led"+i,n:"g",forward:"2 V",rating:"20 mA",resistance:"10 Ω"},
  );
}
assert.equal(parts.length,1000);
const circuit={schema:1,revision:"mixed",ground:"g",stepNs:"100000000",parts};
const observe={parts:["c0","c124","c248","p","d0","d248","buf"]};
const sim=createSimulation(circuit,{observe});
const trace=new Trace(sim.current,[]);
const start=performance.now();
const rss=[];
let expected=0,worst=0,edges=0;
for(let second=1;second<=seconds;second++) {
  for(const frame of sim.samplesUntil(String(second*1e9))) {
    const time=Number(frame.atNs)/1e9;
    const high=Math.floor(time/10)%2===0;
    const target=Math.floor((time-.05)/10)%2===0?5:0;
    expected=target+(expected-target)*Math.exp(-.1/50);
    for(const id of ["c0","c124","c248"]) {
      assert.notEqual(frame.parts[id].volts,null);
      const error=Math.abs(Number(frame.parts[id].volts)-expected);
      worst=Math.max(worst,error);
      assert.ok(error<.01,id+" at "+time+" s: "+error);
    }
    assert.equal(frame.parts.buf.drive,Number(high));
    for(const [id,resistance] of [["d0",1035],["d248",1010]]) {
      assert.ok(Math.abs(Number(frame.parts[id].amps)-(high?3/resistance:0))<1e-9);
    }
    trace.append(frame);
    trace.retain(10e9);
  }
  edges=trace.parts.get("p").edges;
  assert.equal(edges,Math.floor(second/10));
  assert.equal(trace.end,second*1e9);
  assert.ok(trace.parts.get("c0").times.length<=101);
  const elapsed=performance.now()-start;
  await sleep(Math.max(0,second*1000-elapsed));
  rss.push(process.memoryUsage().rss/2**20);
  if(second%60===0 || second===seconds) console.log({second,edges,worst,rssMiB:rss.at(-1),elapsedMs:Math.round(elapsed)});
}
if(seconds===1800) {
  const mean=a=>a.reduce((s,t)=>s+t,0)/a.length;
  const base=mean(rss.slice(600,900)),last=mean(rss.slice(1500));
  console.log({base,last,ratio:last/base});
  assert.ok(last<=1.1*base);
}
