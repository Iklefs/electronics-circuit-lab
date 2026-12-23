const assert=require("node:assert/strict");
const fs=require("node:fs");
const {chromium}=require("playwright");
const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);

async function test() {
  const browser=await chromium.launch({executablePath});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:850},hasTouch:true});
    const errors=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",error=>{errors.push(error.message);console.error(error.message);});
    await page.route("http://localhost/",r=>r.fulfill({path:"dist/CircuitLab.html",contentType:"text/html"}));
    await page.goto("http://localhost/");
    const cmd=name=>page.locator('[data-cmd="'+name+'"]:visible').first().click();
    const paused=()=>page.locator('#status:text("일시정지")').waitFor();
    const example=async name=>{
      await page.click("#project");
      await cmd(name);
      await paused();
    };
    const edit=async(id,value)=>{
      await page.fill(id,value);
      await page.press(id,"Enter");
      await paused();
    };
    const voltage=async expected=>{
      const raw=await page.getAttribute("#reading","title");
      assert.notEqual(raw,"");
      assert.ok(Math.abs(Number(raw.split(" ")[0])-expected)<0.01,raw+" vs "+expected);
    };
    const time=async ms=>assert.equal(await page.innerText("#time"),ms+" ms");
    const step=async()=>{await cmd("step");await paused();};
    const screen=async name=>{
      if(process.env.LAB_SCREENSHOTS) await page.screenshot({path:"/tmp/time-"+name+".png"});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    await page.locator("#status.live").waitFor();
    await example("rc");
    await time(0);
    await voltage(0);
    await step();
    await time(50);
    await voltage(1.967);
    await step();
    await time(100);
    await voltage(3.161);
    await screen("rc");
    for(const speed of ["0.5×","1×","2×"]) {
      await page.selectOption("#speed",speed);
      await cmd("replay");
      await paused();
      await time(100);
      await voltage(3.161);
    }
    await page.locator("#cursor").fill("50000000");
    await time(50);
    await voltage(1.967);
    await page.click("#run");
    await paused();
    await time(100);
    await voltage(3.161);
    await edit("#initial","2 V");
    await time(0);
    await voltage(2);
    await page.selectOption("#increment","100 ms");
    await step();
    await voltage(3.896);
    await cmd("reset-time");
    await paused();
    await voltage(2);
    console.log("T1 PASS RC charging, initial voltage, step, seek, replay at three speeds and reset");

    await example("pulse");
    await voltage(5);
    await page.selectOption("#increment","50 ms");
    for(let i=1;i<=3;i++) {
      await step();
      await time(50*i);
      await voltage(i%2?0:5);
      assert.equal(await page.innerText("#edges"),"전환 "+i+"회");
    }
    await page.setViewportSize({width:768,height:1024});
    await screen("tablet");
    await page.tap('[data-cmd=scope]');
    assert.ok(await page.isHidden("#scope"));
    await step();
    await page.tap('[data-cmd=scope]');
    assert.equal(await page.innerText("#edges"),"전환 4회");
    await voltage(5);
    await cmd("reset-time");
    await paused();
    await page.selectOption("#increment","1000");
    for(let i=1;i<=60;i++) {
      if(i===15 || i===45) await cmd("scope");
      await step();
    }
    await time(60000);
    assert.equal(await page.innerText("#edges"),"전환 1200회");
    await page.selectOption("#increment","50 ms");
    await edit("#value","1 kHz");
    await edit("#low","-2");
    await edit("#high","3.3");
    await step();
    assert.equal(await page.innerText("#edges"),"전환 100회");
    await page.locator("#cursor").fill("500000");
    await voltage(-2);
    await page.setViewportSize({width:390,height:844});
    await screen("mobile");
    const [download]=await Promise.all([page.waitForEvent("download"),cmd("save")]);
    await example("rc");
    await page.setInputFiles("#file",await download.path());
    await page.locator('#channel:text("P1")').waitFor();
    await paused();
    await voltage(3.3);
    await page.setViewportSize({width:1366,height:850});
    assert.equal(await page.inputValue("#value"),"1 k");
    assert.equal(await page.inputValue("#low"),"-2");
    console.log("T2 PASS pulse edges, hidden scope, touch controls, precise cursor and file round trip");

    await page.click("#run");
    await page.waitForFunction(()=>parseFloat(document.querySelector("#time").textContent)>100);
    await page.click("#run");
    await paused();
    const stopped=await page.innerText("#time");
    await page.waitForTimeout(150);
    assert.equal(await page.innerText("#time"),stopped);
    await page.click("#run");
    await page.waitForFunction(ms=>parseFloat(document.querySelector("#time").textContent)>ms,parseFloat(stopped));
    await cmd("reset-time");
    await paused();
    await time(0);
    await page.click("#project");
    await cmd("led");
    await page.locator("#status.live").waitFor();
    assert.ok(await page.isHidden("#timeline"));
    assert.match(await page.innerText("#metrics"),/8\.82 mA/);
    console.log("T3 PASS pause, resume, reset in flight and return to DC");

    const {examples,make}=await import("../workbench/circuit.js");
    const doc=examples.rc();
    doc.parts.push(make("switch","SW1",0,112,{bit:true}));
    doc.wires[2].b="SW1:1";
    doc.wires.push({id:"W5",a:"SW1:0",b:"GND1:0"});
    await page.setInputFiles("#file",{name:"rc-switch.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(doc))});
    await paused();
    await step();
    await voltage(1.967);
    await page.click("[data-part=SW1] .hit");
    await paused();
    await step();
    await page.click("[data-part=C1] .hit");
    await voltage(1.967);
    await page.locator("#cursor").fill("50000000");
    assert.match(await page.textContent("[data-part=SW1]"),/닫힘/);
    await page.locator("#cursor").fill("50000001");
    assert.match(await page.textContent("[data-part=SW1]"),/열림/);
    await cmd("replay");
    await paused();
    await voltage(1.967);
    await page.click("[data-part=SW1] .hit");
    await paused();
    await step();
    await page.click("[data-part=C1] .hit");
    await voltage(3.161);
    assert.deepEqual(errors,[]);
    console.log("T4 PASS live switch edges, charge held while open, replay and resume");
  } finally {await browser.close();}
}
test().catch(error=>{console.error(error);process.exitCode=1;});
