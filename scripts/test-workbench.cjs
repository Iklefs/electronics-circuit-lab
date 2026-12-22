// Self-contained browser checks. No HTTP server or external data is needed.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const file=process.argv[2]||"dist/CircuitLab.html";
const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);
const url="http://localhost/";

async function tabletFlow(page) {
  const session=await page.context().newCDPSession(page);
  const touch=(type,...points)=>session.send("Input.dispatchTouchEvent",{
    type,touchPoints:points.map(({x,y},id)=>({x,y,id})),
  });
  const center=async selector=>{
    return page.locator(selector).evaluate(element=>{
      const box=element.getBoundingClientRect();
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    });
  };
  const tap=selector=>page.tap(selector);
  const ready=()=>page.locator("#status.live").waitFor();
  const scale=async()=>parseInt(await page.innerText("#percent"));
  const pinch=async first=>{
    const other={x:first.x+100,y:first.y};
    await touch("touchStart",first);
    await touch("touchStart",first,other);
    await touch("touchMove",{x:first.x-20,y:first.y-25},{x:other.x+30,y:other.y-25});
    await touch("touchEnd");
  };
  await page.goto(url);
  await ready();
  assert.ok(await page.isVisible("#metrics"));
  assert.ok(await page.isVisible("#value"));
  await tap('[data-preset="1 k"]');
  await ready();
  assert.match(await page.innerText("#metrics"),/2\.97 mA/);
  const initial=await scale();
  const sw=await center("[data-part=SW1] .hit");
  await pinch(sw);
  assert.ok(Math.abs(await scale()-initial*1.5)<2);
  const after=await center("[data-part=SW1] .hit");
  assert.ok(Math.abs(after.x-sw.x+20)<2 && Math.abs(after.y-sw.y+25)<2);
  assert.equal(await page.locator(".part.glowing").count(),1);
  assert.equal(await page.locator("[data-part=R1].selected").count(),1);
  await tap("[data-cmd=fit]");
  await tap('[data-pin="V1:0"]');
  const negative=await center('[data-pin="V1:1"]');
  await pinch(negative);
  assert.equal(await page.locator("[data-wire]").count(),5);
  assert.ok(await page.isVisible('[data-pin="V1:0"].start'));
  await tap("[data-cmd=cancel-wire]");
  await tap("[data-cmd=fit]");
  await tap("#add");
  await page.setViewportSize({width:1024,height:768});
  await page.waitForFunction(()=>!document.querySelector("main").dataset.panel);
  await tap("[data-part=SW1] .hit");
  await ready();
  assert.equal(await page.locator(".part.glowing").count(),0);
  await tap("header .new");
  await tap("[data-add=dc]");
  await tap("[data-add=resistor]");
  await page.locator('[data-pin="R1:0"]').waitFor();
  await ready();
  const from=await center('[data-pin="V1:0"]');
  const to=await center('[data-pin="R1:0"]');
  await touch("touchStart",{x:from.x+21,y:from.y});
  await touch("touchMove",{x:to.x-20,y:to.y});
  await touch("touchEnd");
  await page.locator("[data-wire=W1]").waitFor();
  await tap('[data-pin="V1:1"]');
  await tap('[data-pin="R1:1"]');
  await ready();
  await tap("[data-part=R1] .hit");
  assert.match(await page.innerText("#metrics"),/15\.15 mA/);
  const [download]=await Promise.all([page.waitForEvent("download"),tap("[data-cmd=save]")]);
  await page.setViewportSize({width:768,height:1024});
  await tap("#project");
  await tap("#menu [data-cmd=blank]");
  await page.setInputFiles("#file",await download.path());
  await page.locator('#metrics dd:text("15.15 mA")').waitFor();
  assert.equal(await page.locator("[data-wire]").count(),2);
  console.log("R8 PASS tablet pinch, switch, wiring, rotation and file round trip");
}

async function historyFlow(page) {
  const {examples}=await import("../workbench/circuit.js");
  const saved=()=>page.locator('#saved:text("자동 저장됨")').waitFor();
  const ready=()=>page.locator("#status.live").waitFor();
  const edit=async text=>{
    await page.fill("#value",text);
    await page.press("#value","Enter");
  };
  const check=async value=>{
    await ready();
    assert.equal(await page.inputValue("#value"),value);
    assert.equal(await page.locator("[data-wire]").count(),5);
    assert.equal(await page.locator("[data-part=R1].selected").count(),1);
  };
  await page.goto(url);
  await ready();
  const original=examples.led();
  original.parts[1].value="220";
  const legacy=JSON.stringify({seq:8,time:12345,doc:original});
  await page.evaluate(raw=>localStorage.setItem("circuit-lab:workspace:2:a",raw),legacy);
  await page.reload();
  await check("220");
  await page.click("[data-cmd=in]");
  const scale=await page.innerText("#percent");
  await edit("470");
  await edit("680");
  await page.click("[data-cmd=delete]");
  await page.click("[data-cmd=undo]");
  await saved();
  await page.reload();
  await check("680");
  assert.equal(await page.innerText("#percent"),scale);
  assert.equal(await page.evaluate(()=>localStorage.getItem("circuit-lab:workspace:2:a")),legacy);
  await page.keyboard.press("Control+Shift+z");
  assert.equal(await page.locator("[data-part=R1]").count(),0);
  await page.keyboard.press("Control+z");
  await check("680");
  await page.keyboard.press("Control+z");
  await check("470");
  await page.keyboard.press("Control+z");
  await check("220");
  await page.keyboard.press("Control+Shift+z");
  await check("470");
  await edit("1 k");
  await saved();
  await page.reload();
  await check("1 k");
  assert.ok(await page.isDisabled("[data-cmd=redo]"));
  console.log("R9 PASS migration, undo/redo across reload, branch, selection and wiring");

  // Abort after the snapshot write was queued but before the transaction commits.
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args) {
      const request=put.apply(this,args);
      if(args[1]==="generation") {
        IDBObjectStore.prototype.put=put;
        this.transaction.abort();
      }
      return request;
    };
  });
  await edit("680");
  await page.locator('#recovery span:text("중단")').waitFor();
  await check("680");
  const other=await page.context().newPage();
  await other.goto(url);
  await other.locator("#status.live").waitFor();
  assert.equal(await other.inputValue("#value"),"1 k");
  await page.click("[data-cmd=retry]");
  await saved();
  await other.fill("#value","220");
  await other.press("#value","Enter");
  await other.locator('#recovery span:text("다른 탭")').waitFor();
  assert.equal(await other.inputValue("#value"),"220");
  await other.close();
  await page.reload();
  await check("680");
  await page.click("[data-cmd=undo]");
  await check("1 k");
  await saved();
  console.log("R11 PASS aborted save, retry and stale tab conflict");

  // Commit multiple changes in one task, before the first transaction returns.
  await page.evaluate(()=>{
    for(const value of ["680","470","220"]) {
      const field=document.querySelector("#value");
      field.value=value;
      field.dispatchEvent(new Event("change",{bubbles:true}));
    }
  });
  await saved();
  await page.reload();
  await check("220");
  for(const value of ["470","680","1 k"]) {
    await page.click("[data-cmd=undo]");
    await check(value);
  }
  await saved();
  console.log("R14 PASS queued edits preserve order across reload");
}

async function interruptedExport(page) {
  // Substitute only the picker. Abort a real browser file stream after write.
  await page.addInitScript(()=>{
    window.showSaveFilePicker=async()=>{
      const root=await navigator.storage.getDirectory();
      const handle=await root.getFileHandle("lab.json",{create:true});
      window.readSaved=async()=>JSON.parse(await (await handle.getFile()).text());
      if(!window.interrupt) return handle;
      return {createWritable:async()=>{
        const stream=await handle.createWritable();
        return {
          write:async data=>{await stream.write(data);throw Error("Interrupted");},
          abort:()=>stream.abort(),
        };
      }};
    };
  });
  await page.goto(url);
  await page.locator("#status.live").waitFor();
  const save=async()=>{
    await page.click("#project");
    await page.click("#save-as");
  };
  await save();
  await page.locator('#notice:text("저장했습니다")').waitFor();
  const before=await page.evaluate(()=>window.readSaved());
  assert.equal(before.parts[1].value,"330");
  await page.evaluate(()=>{window.interrupt=true;});
  await page.fill("#value","470");
  await page.press("#value","Enter");
  await page.locator('#saved:text("자동 저장됨")').waitFor();
  await save();
  await page.locator('#notice:text("완료하지 못했습니다")').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.readSaved()),before);
  assert.equal(await page.inputValue("#value"),"470");
  await page.evaluate(()=>{window.interrupt=false;});
  await save();
  await page.locator('#notice:text("저장했습니다")').waitFor();
  const after=await page.evaluate(()=>window.readSaved());
  assert.equal(after.parts[1].value,"470");
  assert.deepEqual(Object.keys(after).sort(),["format","name","parts","wires"]);
  console.log("R12 PASS interrupted file write, old file intact and retry");
}

async function delayedResult(page) {
  await page.addInitScript(()=>{
    window.delayed=[];
    window.Worker=class extends Worker {
      postMessage(message,...args) {
        if(window.hold && message.type==="load") {
          const revision=message.document.revision;
          window.delayed.push(()=>this.onmessage({data:{
            type:"error",revision,diagnostic:{code:"VOLTAGE_CONFLICT",part:"V1"},
          }}));
        } else super.postMessage(message,...args);
      }
    };
  });
  await page.goto(url);
  await page.locator("#status.live").waitFor();
  await page.evaluate(()=>{window.hold=true;});
  await page.fill("#value","680");
  await page.press("#value","Enter");
  await page.locator('#status:text("계산 중")').waitFor();
  await page.click("#run");
  await page.evaluate(()=>{window.delayed.shift()();});
  assert.equal(await page.innerText("#status"),"정지됨");
  assert.doesNotMatch(await page.innerText("#metrics"),/mA/);
  await page.click("#run");
  await page.evaluate(()=>{window.hold=false;});
  await page.click("[data-cmd=undo]");
  await page.locator("#status.live").waitFor();
  await page.evaluate(()=>{window.delayed.shift()();});
  assert.match(await page.innerText("#metrics"),/8\.82 mA/);
  assert.ok(await page.isHidden("#diagnostic"));
  console.log("R13 PASS stopped and superseded worker replies ignored");
}

async function test() {
  const browser=await chromium.launch({executablePath});
  const errors=[];
  async function open(options) {
    const context=await browser.newContext(options);
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    await context.route(url,r=>r.fulfill({path:file,contentType:"text/html"}));
    return page;
  }
  try {
    const page=await open({viewport:{width:1366,height:850}});
    const ready=async()=>page.locator("#status.live").waitFor();
    const cmd=id=>page.locator(`[data-cmd="${id}"]:visible`).click();
    const select=id=>page.locator(`[data-part="${id}"] .hit`).click();
    const value=async text=>{
      await page.fill("#value",text);
      await page.press("#value","Enter");
    };
    const measured=async text=>{
      await ready();
      assert.ok((await page.innerText("#metrics")).includes(text),text);
    };
    await page.goto(url);
    await measured("8.82 mA");
    await cmd("in");
    const zoom=await page.innerText("#percent");
    await value("220");
    await measured("13.04 mA");
    await value("1 kΩ");
    await measured("2.97 mA");
    await page.locator('#saved:text("자동 저장됨")').waitFor();
    await page.reload();
    await measured("2.97 mA");
    assert.equal(await page.innerText("#percent"),zoom);
    await page.click("#project");
    await cmd("previous");
    await measured("13.04 mA");
    await cmd("undo");
    await measured("2.97 mA");
    await cmd("delete");
    await cmd("undo");
    await measured("2.97 mA");
    await page.locator('#saved:text("자동 저장됨")').waitFor();
    assert.equal(await page.innerText("#percent"),zoom);
    assert.equal(await page.locator("[data-part=R1].selected").count(),1);
    console.log("R1 PASS previous snapshot, undo, selection and zoom");

    await page.evaluate(()=>{
      const original=IDBObjectStore.prototype.put;
      window.resumeStorage=()=>{IDBObjectStore.prototype.put=original;};
      IDBObjectStore.prototype.put=function(){throw new DOMException("Quota full","QuotaExceededError");};
    });
    await value("470");
    await measured("6.25 mA");
    await page.locator("#recovery").waitFor();
    assert.match(await page.innerText("#recovery"),/저장 공간/);
    assert.ok(await page.isVisible("#recovery"));
    const [download]=await Promise.all([page.waitForEvent("download"),cmd("backup")]);
    const exported=JSON.parse(fs.readFileSync(await download.path(),"utf8"));
    assert.equal(exported.parts.find(p=>p.id==="R1").value,"470");
    assert.ok(await page.isVisible("#recovery"));
    await page.evaluate(()=>window.resumeStorage());
    await cmd("retry");
    await page.locator('#saved:text("자동 저장됨")').waitFor();
    assert.ok(await page.isHidden("#recovery"));
    await page.reload();
    await measured("6.25 mA");
    await page.setInputFiles("#file",{name:"corrupt.json",mimeType:"application/json",buffer:Buffer.from('{"format":')});
    await page.locator('#notice:text("읽을 수 없습니다")').waitFor();
    await measured("6.25 mA");
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open("circuit-lab:workspace");
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        const tx=db.transaction("snapshots","readwrite"),store=tx.objectStore("snapshots");
        tx.oncomplete=()=>{db.close();resolve();};
        tx.onabort=()=>reject(tx.error);
        const slots=["a","b"].map(id=>store.get("circuit-lab:workspace:2:"+id));
        slots[1].onsuccess=()=>{
          const [a,b]=slots.map(slot=>JSON.parse(slot.result));
          store.put("{","circuit-lab:workspace:2:"+(a.seq>b.seq?"a":"b"));
        };
      };
    }));
    await page.reload();
    await measured("2.97 mA");
    assert.match(await page.innerText("#recovery"),/복원했습니다/);
    await cmd("dismiss");
    console.log("R2 PASS storage full, export, retry and recovery after corruption");

    await value("1e-");
    assert.equal(await page.inputValue("#value"),"1e-");
    assert.match(await page.innerText("#error"),/현재 적용값/);
    await measured("2.97 mA");
    await page.press("#value","Escape");
    await page.click('[data-pin="V1:0"]');
    await page.click('[data-pin="V1:1"]');
    await page.locator('#status.bad').waitFor();
    assert.match(await page.innerText("#diagnostic"),/V1/);
    assert.equal(await page.locator(".part.fault").count(),1);
    assert.equal(await page.locator('[data-part="V1"].fault').count(),1);
    assert.doesNotMatch(await page.innerText("#metrics"),/2\.97 mA/);
    await cmd("fault");
    assert.equal(await page.locator("[data-part=V1].selected").count(),1);
    assert.equal(await page.inputValue("#value"),"5");
    await cmd("undo");
    await ready();
    await select("R1");
    await measured("2.97 mA");
    await select("SW1");
    await measured("0.00 A");
    await cmd("undo");
    await ready();
    assert.equal(await page.locator(".glowing").count(),1);
    await page.click("#project");
    await cmd("logic");
    await ready();
    await select("IN2");
    await ready();
    await select("OUT1");
    await measured("5.00 V");
    console.log("R3 PASS invalid value, short circuit location, undo and logic output");

    await cmd("blank");
    await page.locator("#empty-board").waitFor();
    await cmd("find-part");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"search");
    await page.fill("#search","전원");
    await page.click("[data-add=dc]");
    await page.fill("#search","저항");
    await page.click("[data-add=resistor]");
    await page.locator("#empty-board").waitFor({state:"hidden"});
    await cmd("wire");
    await page.locator('#wiring-guide span:text("첫 번째")').waitFor();
    await page.click('[data-pin="V1:0"]');
    await page.locator('#wiring-guide span:text("두 번째")').waitFor();
    await page.click('[data-pin="R1:0"]');
    await page.click('[data-pin="V1:1"]');
    await page.click('[data-pin="R1:1"]');
    await cmd("select");
    await select("R1");
    await measured("15.15 mA");
    const [newCircuit]=await Promise.all([page.waitForEvent("download"),cmd("save")]);
    await cmd("blank");
    await page.setInputFiles("#file",await newCircuit.path());
    await measured("15.15 mA");
    assert.equal(await page.locator("[data-wire]").count(),2);
    console.log("R6 PASS empty board, part search, wiring prompts, measurement and file round trip");

    await historyFlow(await open());
    await interruptedExport(await open());
    await delayedResult(await open());

    const mobile=await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await mobile.goto(url);
    await mobile.locator("#status.live").waitFor();
    await mobile.tap("[data-part=SW1] .hit");
    await mobile.locator("#status.live").waitFor();
    assert.equal(await mobile.locator(".glowing").count(),0);
    await mobile.tap("[data-part=SW1] .hit");
    await mobile.tap("#project");
    await mobile.tap("#previous");
    await mobile.locator("#status.live").waitFor();
    assert.equal(await mobile.locator(".glowing").count(),0);

    await mobile.tap("#project");
    await mobile.tap("#menu [data-cmd=blank]");
    await mobile.tap("#empty-board [data-cmd=find-part]");
    await mobile.tap("[data-add=dc]");
    await mobile.locator("[data-part=V1]").waitFor();
    await mobile.tap('[data-pin="V1:0"]');
    await mobile.locator('#wiring-guide span:text("두 번째")').waitFor();
    console.log("R7 PASS mobile empty board and visible wiring guidance");

    const tablet=await open({viewport:{width:768,height:1024},isMobile:true,hasTouch:true});
    await tabletFlow(tablet);
    await tablet.close();

    const offline=await open();
    const external=[];
    offline.on("request",r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
    await offline.context().setOffline(true);
    await offline.setContent(fs.readFileSync(file,"utf8"));
    await offline.locator("#status.live").waitFor();
    await offline.click("[data-part=SW1] .hit");
    await offline.locator("#status.live").waitFor();
    assert.equal(await offline.locator(".glowing").count(),0);
    assert.ok(await offline.isVisible("#recovery"));
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
    console.log("R4 PASS mobile touch recovery and offline use without storage");

    // Only the disposable Playwright renderer is interrupted. Keep its
    // in-memory browser context alive to reopen the same origin.
    const context=await browser.newContext();
    context.setDefaultTimeout(5000);
    await context.route(url,r=>r.fulfill({path:file,contentType:"text/html"}));
    const isolated=await context.newPage();
    await isolated.goto(url);
    await isolated.locator("#status.live").waitFor();
    await isolated.fill("#value","680");
    await isolated.press("#value","Enter");
    await isolated.locator('#saved:text("자동 저장됨")').waitFor();
    const session=await context.newCDPSession(isolated);
    const crashed=isolated.waitForEvent("crash");
    const interrupt=session.send("Page.crash").catch(()=>{});
    await crashed;
    await isolated.close();
    await interrupt;
    const reopened=await context.newPage();
    await reopened.goto(url);
    await reopened.locator("#status.live").waitFor();
    assert.equal(await reopened.inputValue("#value"),"680");
    assert.match(await reopened.innerText("#metrics"),/4\.35 mA/);
    assert.equal(await reopened.locator("[data-wire]").count(),5);
    assert.equal(await reopened.locator("[data-part]").count(),5);
    console.log("R5 PASS reopen after test renderer crash");
  } finally {await browser.close();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
