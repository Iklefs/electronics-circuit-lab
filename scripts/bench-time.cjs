// Foreground wall-clock test. Keep this separate from fast functional tests.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);

async function test() {
  const {examples,make}=await import("../workbench/circuit.js");
  const circuit=examples.rc();
  circuit.parts.push(make("pulse","P1",352,0));
  circuit.wires.push({id:"W5",a:"P1:1",b:"GND1:0"});
  const browser=await chromium.launch({executablePath});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:850}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await page.route("http://localhost/",r=>r.fulfill({path:"dist/CircuitLab.html",contentType:"text/html"}));
    await page.goto("http://localhost/");
    await page.locator("#status.live").waitFor();
    await page.setInputFiles("#file",{name:"test.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(circuit))});
    await page.locator('#status:text("일시정지")').waitFor();
    await page.click('[data-part="P1"] .hit');
    const start=await page.evaluate(()=>{
      const cmd=name=>document.querySelector('[data-cmd="'+name+'"]').click();
      const start=performance.now();
      document.querySelector("#run").click();
      for(const ms of [10000,20000,30000,40000]) setTimeout(()=>{
        cmd("scope");cmd(ms%20000?"in":"out");
      },ms);
      setTimeout(()=>{
        document.querySelector("#run").click();
        window.elapsed=performance.now()-start;
      },60000);
      return start;
    });
    for(let i=0;i<5;i++) {
      await page.waitForTimeout(10000);
      console.log(await page.innerText("#time"),await page.innerText("#rate"),await page.innerText("#edges"));
    }
    await page.waitForFunction(()=>window.elapsed>0,null,{timeout:20000});
    await page.locator('#status:text("일시정지")').waitFor();
    const elapsed=await page.evaluate(()=>window.elapsed);
    const time=parseFloat(await page.innerText("#time"));
    const edges=Number((await page.innerText("#edges")).match(/\d+/)[0]);
    console.log({start,elapsed,time,edges,errors});
    assert.deepEqual(errors,[]);
    assert.ok(Math.abs(time-60000)<=600,"Simulation time outside 60 ± 0.6 s");
    assert.equal(edges,Math.floor(time/50));
    await page.click('[data-part="C1"] .hit');
    await page.locator("#cursor").fill("100000000");
    const volts=parseFloat(await page.innerText("#reading"));
    assert.ok(Math.abs(volts-3.161)<=0.01);
    console.log("P2 PASS 60 s, pulse edges, scope, zoom and RC at 100 ms",volts);
  } finally {await browser.close();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
