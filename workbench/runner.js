// A completed worker can accept a fresh load. An in-flight calculation may
// block its queue, so cancellation must terminate that worker immediately.
export function createRunner(Solver,deliver) {
  let worker=null,pending=null;
  function stop() {
    const previous=worker;
    worker=null;
    pending=null;
    previous?.terminate();
  }
  function fail() {
    stop();
    deliver(null,{code:"WORKER_FAILURE"});
  }
  function start() {
    const task=new Solver();
    task.onmessage=({data})=>{
      if(worker!==task || pending===null || data.revision!==pending) return;
      if(data.type!=="ready" && data.type!=="error") return;
      pending=null;
      if(data.type==="error") deliver(null,data.diagnostic);
      else deliver(data.frame);
    };
    task.onerror=task.onmessageerror=()=>{
      if(worker===task) {
        if(pending!==null) fail();
        else stop();
      }
    };
    return task;
  }
  function run(document) {
    if(pending!==null) stop();
    try {
      worker??=start();
      pending=document.revision;
      worker.postMessage({type:"load",document});
    } catch {fail();}
  }
  return {run,stop};
}
