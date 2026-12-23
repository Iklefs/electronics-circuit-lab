// A busy worker may have a batch in transit. Terminate it on replacement,
// but reuse an idle one for the next document.
export function createRunner(Solver,deliver,receive,complete) {
  let worker=null,revision=null,pending=null;
  function stop() {
    const previous=worker;
    worker=null;
    revision=pending=null;
    previous?.terminate();
  }
  function fail() {
    stop();
    deliver(null,{code:"WORKER_FAILURE"});
  }
  function start() {
    const task=new Solver();
    task.onmessage=({data})=>{
      if(worker!==task || pending===null || data.revision!==revision) return;
      if(data.type==="samples" && pending==="advance") {
        const pause=receive(data.frames);
        if(worker===task) task.postMessage({type:"ack",pause});
      } else if(data.type==="complete" && pending==="advance") {
        pending=null;
        complete(Number(data.targetNs));
      } else if(data.type==="ready" && pending==="load") {
        pending=null;
        deliver(data.frame,undefined,data.compact);
      } else if(data.type==="error") {
        pending=null;
        deliver(null,data.diagnostic);
      }
    };
    task.onerror=task.onmessageerror=()=>{
      if(worker===task) {
        if(pending!==null) fail();
        else stop();
      }
    };
    return task;
  }
  function run(document,compact=true) {
    if(pending!==null) stop();
    try {
      worker??=start();
      revision=document.revision;
      pending="load";
      worker.postMessage({type:"load",document,compact});
    } catch {fail();}
  }
  function advance(ns,events) {
    if(!worker || pending!==null) throw Error("Worker not ready");
    pending="advance";
    try {worker.postMessage({type:"advance",targetNs:String(ns),events});}
    catch {fail();}
  }
  return {run,advance,stop};
}
