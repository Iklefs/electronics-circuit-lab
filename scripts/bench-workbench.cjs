// Run against any portable build. The browser has no network dependencies.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {cpus,platform}=require("node:os");

async function bench(file) {
  const {make,examples}=await import("../workbench/circuit.js");
  const half=examples.blank();
  half.name="반가산기";
  half.parts=[
    make("input","IN1",-208,-80),make("input","IN2",-208,80),
    make("xor","U1",0,-80),make("and","U2",0,80),
    make("probe","OUT1",208,-80),make("probe","OUT2",208,80),
  ];
  half.wires=[["IN1:0","U1:0"],["IN1:0","U2:0"],["IN2:0","U1:1"],["IN2:0","U2:1"],["U1:2","OUT1:0"],["U2:2","OUT2:0"]]
    .map(([a,b],i)=>({id:"W"+(i+1),a,b}));
  const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);
  const browser=await chromium.launch({executablePath});
  try {
    console.log(platform(),cpus()[0].model,"Chromium",browser.version(),file);
    for (const [kind,circuit] of [["LED",examples.led()],["HALF",half]]) {
      const page=await browser.newPage({viewport:{width:1366,height:850}});
      await page.route("http://localhost/",r=>r.fulfill({path:file,contentType:"text/html"}));
      await page.addInitScript(()=>{
        window.stats={workers:0,loads:0};
        window.Worker=class extends Worker {
          constructor(...args) {super(...args);window.stats.workers++;}
          postMessage(data,...args) {if(data.type==="load") window.stats.loads++;super.postMessage(data,...args);}
        };
      });
      await page.goto("http://localhost/");
      await page.locator("#status.live").waitFor();
      await page.setInputFiles("#file",{name:"test.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(circuit))});
      await page.waitForFunction(name=>document.querySelector("#title").textContent===name && document.querySelector("#status.live"),circuit.name);
      await page.waitForFunction(()=>document.querySelector("#notice").hidden);
      const result=await page.evaluate(async kind=>{
        const raf=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())));
        const get=s=>document.querySelector(s);
        const part=id=>get(`[data-part="${id}"]`);
        const bit=id=>+part(id).querySelector(".symbol text").textContent;
        const press=id=>{
          const box=part(id).querySelector(".hit").getBoundingClientRect();
          const x=box.x+box.width/2,y=box.y+box.height/2;
          for(const type of ["pointerdown","pointerup"]) {
            document.elementFromPoint(x,y).dispatchEvent(new PointerEvent(type,{
              bubbles:true,cancelable:true,pointerId:1,pointerType:"mouse",clientX:x,clientY:y,
            }));
          }
        };
        const samples=[];
        const initial=stats.loads;
        let a=0,b=0,lit=true;
        for(let i=0;i<=100;i++) {
          const led=kind==="LED";
          if(led) lit=!lit;
          else if(i%2) b^=1;
          else a^=1;
          await raf();
          const t=performance.now();
          press(led?"SW1":i%2?"IN2":"IN1");
          const input=await raf()-t;
          const accepted=led?part("SW1").textContent.includes(lit?"닫힘":"열림"):bit("IN1")===a&&bit("IN2")===b;
          if (!accepted) throw Error("Missing input "+i);
          while(!get("#status.live")) {
            if(performance.now()-t>3000) throw Error("Timeout "+i);
            await raf();
          }
          const output=performance.now()-t;
          const valid=led?part("D1").classList.contains("glowing")===lit:bit("OUT1")===(a^b)&&bit("OUT2")===(a&b);
          if (!valid) throw Error("Wrong output "+i);
          samples.push({input,output});
        }
        const first=samples.shift();
        function measure(key,limit) {
          const times=samples.map(s=>s[key]).sort((a,b)=>a-b);
          return {p50:+times[49].toFixed(1),p95:+times[94].toFixed(1),within:times.filter(t=>t<=limit).length};
        }
        return {firstMs:+first.output.toFixed(1),input:measure("input",50),output:measure("output",100),
          loads:stats.loads-initial,workers:stats.workers};
      },kind);
      console.log(kind,JSON.stringify(result));
      assert.equal(result.loads,101);
      if(result.firstMs>200||result.input.within<95||result.output.within<95) process.exitCode=1;
      await page.close();
    }
    // Hold a settled voltage divider, then alternate pan and zoom. Neither
    // the electrical model nor the selected component should change.
    const page=await browser.newPage({viewport:{width:1366,height:850}});
    await page.addInitScript(()=>{
      window.loads=0;
      window.Worker=class extends Worker {
        postMessage(data,...args) {if(data.type==="load") window.loads++;super.postMessage(data,...args);}
      };
    });
    await page.route("http://localhost/",r=>r.fulfill({path:file,contentType:"text/html"}));
    await page.goto("http://localhost/");
    const divider=examples.blank();
    divider.name="전압 분배기";
    divider.parts=[make("dc","V1",-208,0),make("resistor","R1",0,-144,{value:"1 k"}),
      make("resistor","R2",208,0,{value:"1 k",rotation:1})];
    divider.wires=[{id:"W1",a:"V1:0",b:"R1:0"},{id:"W2",a:"R1:1",b:"R2:0"},{id:"W3",a:"R2:1",b:"V1:1"}];
    await page.setInputFiles("#file",{name:"divider.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(divider))});
    await page.locator('#metrics dd:text("2.50 V")').waitFor();
    const start=await page.evaluate(()=>window.loads);
    await page.waitForTimeout(30000);
    for(let i=0;i<20;i++) {
      await page.locator(i%2?"[data-cmd=out]":"[data-cmd=in]").click();
      await page.mouse.move(360,205);
      await page.mouse.down({button:"middle"});
      await page.mouse.move(i%2?340:380,205,{steps:3});
      await page.mouse.up({button:"middle"});
    }
    const loads=await page.evaluate(()=>window.loads)-start;
    assert.equal(loads,0);
    assert.equal(await page.locator('[data-part="R1"].selected').count(),1);
    assert.match(await page.locator("#metrics").innerText(),/2\.50 V/);
    console.log("IDLE divider, 30s then 20 pan/zoom pairs, additional loads:",loads);
  } finally {await browser.close();}
}
bench(process.argv[2]||"dist/CircuitLab.html").catch(e=>{console.error(e);process.exitCode=1;});
