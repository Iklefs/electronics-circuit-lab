const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const {cpus,platform,totalmem}=require("node:os");

function fixture(make,kind) {
  const parts=[],wires=[];
  const add=(...args)=>parts.push(make(...args));
  const link=(a,b)=>wires.push({id:"W"+(wires.length+1),a,b});
  if(kind==="digital") {
    add("pulse","P1",-192,0,{value:"1 k"});
    add("input","IN1",-192,160,{bit:true});
    for(let i=1;i<=10000;i++) {
      const row=Math.floor((i-1)/100),col=(i-1)%100;
      add("xor","U"+i,(row%2?99-col:col)*192,row*192);
      link(i===1?"P1:0":"U"+(i-1)+":2","U"+i+":0");
      link(i===1?"IN1:0":"U"+(i-1)+":1","U"+i+":1");
    }
  } else {
    // The netlist adds the fourth part, the gates' shared 5 V supply.
    add("pulse","P1",-576,0,{value:"0.05"});
    add("not","U1",-384,0);
    add("not","U2",-192,0);
    link("P1:0","U1:0");link("U1:1","U2:0");
    for(let i=1;i<=249;i++) {
      const x=((i-1)%16)*384,y=Math.floor((i-1)/16)*352;
      add("resistor","R"+i,x,y,{value:"100 k"});
      add("capacitor","C"+i,x+192,y,{value:"500 µ"});
      add("resistor","R"+(i+249),x,y+160,{value:"1 k"});
      add("led","D"+i,x+192,y+160);
      link(i===1?"P1:0":"R"+(i-1)+":0","R"+i+":0");
      link("R"+i+":1","C"+i+":0");
      link(i===1?"P1:1":"C"+(i-1)+":1","C"+i+":1");
      link(i===1?"U2:1":"R"+i+":0","R"+(i+249)+":0");
      link("R"+(i+249)+":1","D"+i+":0");
      link("C"+i+":1","D"+i+":1");
    }
  }
  return {name:kind,format:"circuit-lab/1",parts,wires};
}

async function check() {
  const {make}=await import("../workbench/circuit.js");
  const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);
  const browser=await chromium.launch({executablePath});
  try {
    console.log(platform(),cpus()[0].model,Math.round(totalmem()/2**20),"MiB Chromium",browser.version());
    const errors=[];
    const page=await browser.newPage({viewport:{width:1366,height:850}});
    page.setDefaultTimeout(15000);
    page.on("pageerror",error=>{errors.push(error.message);console.error(error.message);});
    await page.route("http://localhost/",r=>r.fulfill({path:"dist/CircuitLab.html",contentType:"text/html"}));
    await page.addInitScript(()=>{
      window.counts={loads:0,terminations:0,frames:0,batches:0};
      window.Worker=class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener("message",({data})=>{
            if(data.type==="ready") window.firstReading=new WeakRef(data.frame.parts.P1??data.frame.parts);
            if(data.type==="samples") {
              counts.batches++;
              counts.frames+=data.frames.filter(p=>p.frame).length;
            }
          });
        }
        postMessage(data,...args) {if(data.type==="load") counts.loads++;super.postMessage(data,...args);}
        terminate() {counts.terminations++;super.terminate();}
      };
    });
    const cmd=name=>page.locator('[data-cmd="'+name+'"]:visible').first().click();
    const waitStatus=text=>page.waitForFunction(t=>document.querySelector("#status").textContent===t,text);
    const paused=()=>waitStatus("일시정지");
    const saved=()=>page.waitForFunction(()=>document.querySelector("#saved").textContent==="자동 저장됨");
    const open=async doc=>{
      await page.setInputFiles("#file",{name:"test.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(doc))});
      await page.waitForFunction(name=>document.querySelector("#title").textContent===name,doc.name);
    };
    const download=async(button="save")=>{
      const result=page.waitForEvent("download");
      await cmd(button);
      return JSON.parse(fs.readFileSync(await (await result).path(),"utf8"));
    };
    const locate=async id=>{
      await page.keyboard.press("Control+f");
      await page.fill("#locate",id);
      await page.press("#locate","Enter");
      await page.locator('.selected[data-'+(id.startsWith("W")?"wire":"part")+'="'+id+'"]').waitFor();
    };
    await page.goto("http://localhost/");
    await waitStatus("실행 중");
    if(!process.argv.includes("--bench")) {
      await page.click("#project");await cmd("repeat");
      await waitStatus("실행 중");
      const count="1000000000000000000000000",penultimate=String(BigInt(count)-1n);
      const positions=async levels=>{
        const loads=await page.evaluate(()=>counts.loads);
        for(const [i,position] of ["1",penultimate,count].entries()) {
          await page.click('[data-position="'+position+'"]');
          assert.equal(await page.inputValue("#bank-position"),position);
          assert.equal(await page.innerText("#metrics dl div:last-child dd"),levels[i]);
        }
        assert.equal(await page.evaluate(()=>counts.loads),loads);
      };
      await positions("110");
      await page.fill("#bank-count","8");await page.press("#bank-count","Enter");
      assert.match(await page.innerText("#bank-error"),/개별 변경/);
      await page.selectOption("#bank-override","");
      await waitStatus("실행 중");
      await positions("111");
      await page.selectOption("#bank-override","buf");
      await waitStatus("실행 중");
      const file=await download();
      assert.deepEqual(file.parts[1].overrides,[{index:penultimate,model:"buf"}]);
      assert.equal(file.parts[1].count,count);
      await page.click("#project");await cmd("logic");
      await open(file);await waitStatus("실행 중");
      await positions("110");
      await page.click('[data-part="IN1"] .hit',{force:true});
      await waitStatus("실행 중");
      await locate("B1");
      await positions("001");
      await saved();await page.reload();await waitStatus("실행 중");
      assert.equal(await page.inputValue("#bank-position"),count);
      assert.equal(await page.inputValue("#bank-override"),"buf");
      console.log("S1 PASS 10^24 instances, navigation, override, resize protection, export/import and reload");
    }
    for(const kind of ["digital","mixed"]) {
      const doc=fixture(make,kind);
      const digital=kind==="digital";
      const ids=digital?["U10000","U9999"]:["C1","R1"];
      const start=performance.now();
      await open(doc);
      await paused();
      console.log(kind,"open ms",Math.round(performance.now()-start));
      await saved();
      assert.equal(await page.locator("#board.overview").count(),1);
      assert.equal(await page.locator("[data-part]").count(),0);
      await locate(ids[0]);
      assert.ok(await page.locator("[data-part]").count()<100);
      await page.selectOption("#increment","1000");
      if(process.argv.includes("--bench")) {
        const timings=await page.evaluate(measure,ids);
        for(const [key,samples] of Object.entries(timings)) {
          samples.sort((a,b)=>a-b);
          console.log(kind,key,{count:samples.length,p95:samples[94],max:samples.at(-1)});
          assert.equal(samples.length,100);
          assert.ok(samples[94]<=100,key+" p95");
          if(key==="stop") assert.ok(samples.at(-1)<=500,"stop maximum");
        }
        continue;
      }
      if(digital) {
        const baseline=await page.evaluate(()=>counts.frames);
        for(let i=1;i<=10;i++) {
          await cmd("step");await paused();
          assert.equal(await page.innerText("#time"),i*1000+" ms");
          assert.equal(await page.innerText("#reading"),"5.000 V");
        }
        assert.equal(await page.evaluate(()=>counts.frames)-baseline,1);
        await locate("P1");
        assert.equal(await page.innerText("#edges"),"전환 20000회");
        await page.selectOption("#retention","1000000000");
        assert.equal(await page.getAttribute("#cursor","min"),"9000000000");
        await page.locator("#cursor").press("Home");
        assert.equal(await page.innerText("#time"),"9000 ms");
        await page.locator("#cursor").press("End");
        await locate("W20000");
        await locate(ids[0]);
      }
      await page.click("#run");
      await waitStatus("실행 중");
      await locate(ids[1]);
      assert.deepEqual(await download(),doc);
      await cmd("stop-time");await waitStatus("중지됨");
      const time=await page.innerText("#time");
      await page.waitForTimeout(250);
      assert.equal(await page.innerText("#time"),time);
      assert.match(await page.innerText("#rate"),/마지막/);
      await page.click("#run");await paused();
      assert.equal(await page.innerText("#time"),"0 ms");
      await page.keyboard.press("ArrowDown");await saved();
      const edited=await download();
      const y=file=>file.parts.find(p=>p.id===ids[1]).y;
      assert.equal(y(edited),y(doc)+16);
      await cmd("undo");await paused();await saved();
      assert.deepEqual(await download(),doc);
      if(!digital) {
        await page.reload();await paused();
        await cmd("redo");await paused();await saved();
        assert.deepEqual(await download(),edited);
        await cmd("undo");await paused();await saved();
        await page.evaluate(()=>{
          const original=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(){
            IDBObjectStore.prototype.put=original;
            throw new DOMException("Quota full","QuotaExceededError");
          };
        });
        await page.click("#run");await waitStatus("실행 중");
        await page.keyboard.press("ArrowDown");
        await page.locator('#recovery span:text("저장 공간")').waitFor();
        await cmd("stop-time");await waitStatus("중지됨");
        assert.deepEqual(await download("backup"),edited);
        await page.click("#project");await cmd("previous");await saved();await paused();
        assert.deepEqual(await download(),doc);
        await page.evaluate(()=>{
          document.querySelector('[data-cmd="reset-time"]').click();
          document.querySelector('[data-cmd="stop-time"]').click();
        });
        await waitStatus("중지됨");
        assert.equal(await page.innerText("#rate"),"측정 전 중지");
        console.log("S4 PASS restart with redo, quota failure, stop, backup and previous snapshot");
      }
      console.log(digital?"S2 PASS 10000 gates, 20000 edges, retention and last wire":"S3 PASS 1000 mixed elements",
        "navigate, export, stop, restart, edit, undo");
      // History can keep earlier circuits, but never their waveform data.
      for(let i=0;i<3;i++) {
        if(!digital && i===0) {await page.click("#run");await paused();}
        await page.selectOption("#increment",{label:"1 ms"});
        await cmd("step");await paused();
        const loads=await page.evaluate(()=>{
          window.previousReading=window.firstReading;
          return counts.loads;
        });
        await open(doc);
        await page.waitForFunction(n=>counts.loads>n,loads);
        await paused();await saved();
        await page.requestGC();
        assert.ok(await page.evaluate(()=>!window.previousReading.deref() && !!window.firstReading.deref()));
      }
      console.log("S5 PASS",kind,"previous pulse sample released on three successive opens");
    }
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
}
check().catch(error=>{console.error(error);process.exitCode=1;});

// Dispatch actual board gestures and check the resulting selection and view
// on the next animation frame. Each stop interrupts a new 1 s solve.
async function measure(ids) {
  const get=s=>document.querySelector(s);
  const raf=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())));
  function pointer(type,x,y,button=0) {
    document.elementFromPoint(x,y).dispatchEvent(new PointerEvent(type,{
      bubbles:true,cancelable:true,pointerId:1,pointerType:"mouse",button,clientX:x,clientY:y,
    }));
  }
  const result={pan:[],select:[],stop:[]};
  const board=get("#board").getBoundingClientRect();
  const x=board.x+board.width/2,y=board.y+board.height/2;
  get("#run").click();
  const initial=counts.loads;
  for(let i=0;i<100;i++) {
    const dx=i%2?-96:96;
    const old=get("#world").getAttribute("transform");
    await raf();
    let start=performance.now();
    pointer("pointerdown",x,y,1);pointer("pointermove",x+dx,y,1);pointer("pointerup",x+dx,y,1);
    result.pan.push(await raf()-start);
    if(old===get("#world").getAttribute("transform")) throw Error("Missing pan "+i);
    const id=ids[(i+1)%2];
    const rect=get('[data-part="'+id+'"] .hit').getBoundingClientRect();
    const cx=rect.x+rect.width/2,cy=rect.y+rect.height/2;
    await raf();
    start=performance.now();
    pointer("pointerdown",cx,cy);pointer("pointerup",cx,cy);
    result.select.push(await raf()-start);
    if(get(".part.selected")?.dataset.part!==id) throw Error("Missing selection "+id+" "+i);
  }
  if(initial!==counts.loads) throw Error("Navigation reloaded the simulation");
  get('[data-cmd="stop-time"]').click();
  for(let i=0;i<100;i++) {
    get("#run").click();
    const limit=performance.now()+15000;
    while(get("#status").textContent!=="일시정지") {
      if(performance.now()>limit) throw Error("Restart timeout "+i);
      await raf();
    }
    const before=counts.terminations;
    await raf();
    const batches=counts.batches;
    get('[data-cmd="step"]').click();
    while(counts.batches===batches) {
      if(performance.now()>limit) throw Error("No sample before stop "+i);
      await raf();
    }
    if(get("#status").textContent!=="계산 중") throw Error("Missing advance "+i);
    const start=performance.now();
    get('[data-cmd="stop-time"]').click();
    result.stop.push(await raf()-start);
    if(counts.terminations!==before+1 || get("#status").textContent!=="중지됨") throw Error("Missing stop "+i);
  }
  return result;
}
