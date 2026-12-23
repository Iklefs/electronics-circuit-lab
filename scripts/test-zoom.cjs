const {chromium}=require("playwright");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const assert=require("node:assert/strict");

// Use Chromium's own page zoom, including its viewport and media-query changes.
async function test() {
  const executablePath=process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"lab-zoom-"));
  const profile=path.join(dir,"Default");
  fs.mkdirSync(profile);
  // Chromium uses log base 1.2 and a partition-specific preference key.
  const zoom=Math.log(2)/Math.log(1.2);
  fs.writeFileSync(path.join(profile,"Preferences"),JSON.stringify({
    partition:{default_zoom_level:{0:zoom,x:zoom}}
  }));
  const context=await chromium.launchPersistentContext(dir,{
    executablePath,viewport:null,reducedMotion:"reduce",args:["--window-size=1280,960","--force-device-scale-factor=1"]
  });
  try {
    const page=context.pages()[0];
    page.setDefaultTimeout(6500);
    await page.route("http://localhost/",r=>r.fulfill({path:"dist/CircuitLab.html",contentType:"text/html"}));
    await page.goto("http://localhost/");
    assert.deepEqual(await page.evaluate(()=>[outerWidth,innerWidth,devicePixelRatio]),[1280,640,2]);
    await page.click("[data-part=D1] .hit");
    await page.click("#inspect");
    await page.click("#why summary");
    await page.click("[data-related=R1]");
    await page.click('[data-preset="1 k"]');
    await page.locator("#metrics").filter({hasText:"2.97 mA"}).waitFor();
    await page.click("#properties [data-cmd=properties]");
    await page.click("#tools [data-cmd=undo]");
    await page.click("#inspect");
    await page.locator("#metrics").filter({hasText:"8.82 mA"}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    console.log("C6 PASS Chromium 200% zoom, reduced motion, LED explanation, change and undo");
  } finally {
    await context.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;});
