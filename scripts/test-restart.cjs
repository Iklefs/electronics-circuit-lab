// Exercise an abrupt shutdown in a disposable browser profile only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {chromium} = require("playwright");
const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined);

async function test() {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),"lab-restart-"));
  let context;
  async function launch() {
    context=await chromium.launchPersistentContext(profile,{executablePath});
    context.setDefaultTimeout(5000);
    const page=context.pages()[0];
    await page.route("http://localhost/",r=>r.fulfill({path:"dist/CircuitLab.html",contentType:"text/html"}));
    await page.goto("http://localhost/");
    await page.locator("#status.live").waitFor();
    return page;
  }
  try {
    const page=await launch();
    await page.fill("#value","680");
    await page.press("#value","Enter");
    await page.locator('#saved:text("자동 저장됨")').waitFor();
    const browser=context.browser();
    const session=await browser.newBrowserCDPSession();
    const disconnected=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error("Test browser did not disconnect")),10000);
      browser.once("disconnected",()=>{clearTimeout(timer);resolve();});
    });
    session.send("Browser.crash").catch(()=>{});
    await disconnected;
    const reopened=await launch();
    assert.equal(await reopened.inputValue("#value"),"680");
    assert.match(await reopened.innerText("#metrics"),/4\.35 mA/);
    assert.equal(await reopened.locator("[data-wire]").count(),5);
    assert.equal(await reopened.locator("[data-part]").count(),5);
    await reopened.click('[data-cmd="undo"]');
    assert.equal(await reopened.inputValue("#value"),"330");
    console.log("R10 PASS browser process crash, restart and undo");
  } finally {
    await context?.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:3});
  }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
