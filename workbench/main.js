import {allocator,project,physical,packageParts,unpack,insert,extract,removeParts,moveParts,rotateParts,center,parentOf,owner} from "./modules.js";
import {bulkFields,bulkPatch,packageDialog,faceDialog,showShelf,keepChip,openPlacement,titleOf} from "./editor-ui.js";
import {personalView,updateFace,momentary,soundOutput} from "./controls.js";
import {quantity} from "../simulation/model.js";
import {storageTypes} from "./sequential.js";
import {exportDialog} from "./export-ui.js";
import {download} from "./export.js";
import {commandKeys} from "./commands.js";
import {historyEntry,historyDocument} from "./history.js";
import {bankSettings,rowIndex,bankPath} from "./bank.js";
import {resolvePath} from "../simulation/repeat.js";
import {openBrowserWorkspace,validView} from "./workspace.js";
import {layout} from "./viewport.js";
import {Timeline} from "./timeline.js";
import {setupScope} from "./scope.js";
import {createRunner} from "./runner.js";
import Solver from "../simulation/worker.js?worker&inline";
import { catalog, chipHeight, checkedValue, examples, grid, make, mapChipPorts, netlist, restore, route } from "./circuit.js";
import { draw, pathOf, esc, wireSignals } from "./draw.js";
import { icon } from "./art.js";
import { fields, library, metrics, shortcuts, toolButtons } from "./panels.js";

const $ = s=>document.querySelector(s);
const board=$("#board"), main=$("main"), dialog=$("#dialog");
const recovery=$("#recovery");
const largePortrait="(min-width:901px) and (max-width:1100px) and (orientation:portrait) and (any-pointer:coarse)";
const mobile=matchMedia("(max-width:900px), "+largePortrait);
const bottomInspector=matchMedia("(min-width:621px) and (max-width:900px) and (min-height:760px), "+largePortrait);
let doc=examples.led(), selected="R1", mode="select",start=null, running=true;
let frame, nets=new Map(), endpoints, problem="",faults=new Set(),rev=0;
let past=[], future=[], pointer, space=false, messageTimer;
let camera={x:0,y:0,k:1}, autoFit=true;
let workspace,unsaved=false,saveQueue=Promise.resolve(),pendingSaves=0;
let position="1",watch=null,buzzers=[],partIndex;
const personal=personalView(notice);
const sound=soundOutput(notice);
const contacts=momentary((id,bit)=>{
  if(bit && timed && (clock.reviewing || clock.playing && clock.replay || clock.stopped)) {
    notice("기록 끝으로 이동하거나 재시작한 뒤 버튼을 누르세요.");
    return false;
  }
  if(!bit && timed && (clock.stopped || clock.reviewing || clock.playing && clock.replay)) return true;
  if(timed && clock.trace && !problem) {
    clock.input({type:"button",id,bit});
  } else simulate();
  renderBoard();readings();
  return true;
});
let scope=null,trail=[],sheet,multi=new Set(),clipboard,spacing;
const currentSheet=()=>sheet??=project(doc,scope);
const invalidate=()=>{geometry=null;sheet=null;partIndex=null;};
const viewState=()=>({selected:selected??null,multi:[...multi],scope,camera:{...camera},autoFit,position});
const localView=()=>({...viewState(),watch,trail:trail.slice()});
// Wire, port and membership data are immutable between edits.
const snapshot=()=>({
  doc:{...doc,parts:doc.parts.map(p=>({...p})),wires:doc.wires.slice(),
    ...(doc.groups && {groups:doc.groups.map(g=>({...g}))}),...(doc.face && {face:doc.face.slice()})},
  view:localView(),
});
const stamp=time=>time ? new Date(time).toLocaleString("ko-KR",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit"}):"이전 버전";
const all=()=>[...doc.parts,...(doc.groups??[]),...doc.wires];
const selection=()=>selected && (currentSheet().parts.find(p=>p.id===selected)??currentSheet().wires.find(w=>w.id===selected));
const ids=()=>multi.size?[...multi]:selection()?.type?[selected]:[];
function select(list) {
  selected=list.at(-1)??null;
  multi=new Set(list.length>1?list:[]);
}
function toggle(id) {
  const next=new Set(ids());
  if(!next.delete(id)) next.add(id);
  select([...next]);paint();
}
function newId(prefix) {return allocator(doc)(prefix);}
function notice(s="") {
  clearTimeout(messageTimer);
  const el=$("#notice");
  el.hidden=!s;
  el.textContent=s;
  if (s) messageTimer=setTimeout(()=>notice(),3000);
}
function displayStorage(message="",retry=false) {
  recovery.hidden=!message;
  recovery.querySelector("span").textContent=message;
  recovery.querySelector("[data-cmd=retry]").hidden=!retry;
  recovery.querySelector("[data-cmd=backup]").hidden=!unsaved;
  recovery.querySelector("[data-cmd=dismiss]").hidden=unsaved;
}
function previousRecord() {
  return unsaved?workspace?.current:workspace?.previous;
}
function refreshRecoveryMenu() {
  const record=previousRecord();
  $("#previous").hidden=!record;
  if(record) {
    $("#previous small").textContent=record.doc.name;
    $("#previous time").textContent=stamp(record.time);
  }
}
function storageFailed(error) {
  unsaved=true;
  $("#saved").textContent="저장 안 됨";
  const conflict=error.name==="ConflictError";
  const message=conflict?"다른 탭의 저장본이 바뀌었습니다. 이 탭의 작업을 파일로 보관하세요.":
    error.name==="QuotaExceededError"?"저장 공간이 부족해 마지막 변경을 저장하지 못했습니다.":
    error.name==="AbortError"?"자동 저장이 중단됐습니다. 다시 저장하거나 파일로 보관하세요.":
    "자동 저장을 사용할 수 없습니다. 작업을 파일로 보관하세요.";
  displayStorage(message,!conflict);
}
function saveLocal() {
  // Capture the edit before yielding. A newer edit may arrive during a write.
  const state=snapshot(),history={past:past.slice(),future:future.slice()};
  pendingSaves++;
  $("#saved").textContent="저장 중";
  saveQueue=saveQueue.then(async()=>{
    try {
      workspace??=await openBrowserWorkspace();
      await workspace.save(state.doc,state.view,history);
      if(pendingSaves===1) {
        unsaved=false;
        displayStorage();
        $("#saved").innerHTML=icon("check",16)+(workspace.durable?"자동 저장됨":"임시 저장됨");
      }
    } catch(error) {
      if(pendingSaves===1) storageFailed(error);
    } finally {
      pendingSaves--;
      if(!$("#menu").hidden) refreshRecoveryMenu();
    }
  });
}
function setProject(next,state) {
  contacts.clear();
  doc=next;spacing=null;
  watch=next.parts.some(p=>p.id===state?.watch)?state.watch:null;
  trail=Array.isArray(state?.trail)?state.trail.filter(validView):[];
  restoreView(state);
}
function restoreView(state) {
  scope=doc.groups?.find(g=>g.id===state?.scope)?.id??null;
  invalidate();start=null;mode="select";
  const {parts}=currentSheet();
  selected=state?state.selected:(
    parts.find(p=>p.type==="capacitor")??parts.find(p=>p.type==="pulse")??
    parts.find(p=>p.type==="clock")??parts.find(p=>p.type==="button")??parts.find(p=>p.type==="chip"||p.type==="repeat")??parts.find(p=>p.id==="R1")??parts[0])?.id;
  if(!selection()) selected=null;
  multi=new Set();
  if(Array.isArray(state?.multi) && state.multi.length) {
    const wanted=new Set(state.multi);
    select(parts.filter(p=>wanted.has(p.id)).map(p=>p.id));
  }
  position=state?.position??"1";
  if(state && !state.autoFit) {
    camera={...state.camera};autoFit=false;view();
  } else fit();
}
function enterChip(id) {
  trail.push(viewState());
  restoreView({scope:id,autoFit:true});
  main.dataset.panel="";paint();
}
function goBack() {
  if(!trail.length && !scope) return;
  restoreView(trail.pop()??{scope:parentOf(doc,scope),autoFit:true,selected:scope});
  main.dataset.panel="";paint();
}
async function restoreLocal() {
  try {
    workspace=await openBrowserWorkspace();
    const {current,damaged,historyDamaged}=workspace;
    ({past,future}=workspace.history);
    if(current) {
      setProject(structuredClone(current.doc),current.view);
      $("#saved").textContent="저장본 복원됨";
      if(damaged) displayStorage(`손상된 저장본이 있어 ${stamp(current.time)}의 회로를 복원했습니다. 이후 수정은 확인할 수 없습니다.`);
      else if(historyDamaged) displayStorage("회로를 복원했지만 편집 이력이 손상되어 실행 취소와 다시 실행 기록을 열 수 없습니다.");
    } else if(damaged) displayStorage("자동 저장본을 읽지 못했습니다. 예제를 열었습니다. 저장해 둔 파일을 열어 주세요.");
  } catch(error) {storageFailed(error);}
}
window.addEventListener("pagehide",()=>{
  if(!unsaved && !pendingSaves) try {workspace?.remember(localView());} catch { /* the circuit is already saved */ }
});
let rendered,geometry,scene,lastMeasurement,timed=false;
const clock=new Timeline((ns,events)=>runner.advance(ns,events),()=>{
  if(!timed || problem) return;
  if(clock.stopped || frame?.atNs!==String(clock.cursor)) {
    frame=clock.trace?.read(clock.cursor);
    renderBoard();
  }
  readings();
});
const updateScope=setupScope(clock);
function atCursor(part) {
  if(part?.type==="button") part={...part,bit:contacts.held.has(part.id)};
  const bits=timed && clock.trace?.bits.get(part?.id);
  return bits && (clock.stopped || clock.reviewing || clock.replay && clock.playing)
    ? {...part,...bits.at(clock.cursor)}:part;
}
function renderBoard() {
  geometry??=layout(currentSheet());
  const next=geometry.windowAt(camera,board.clientWidth,board.clientHeight);
  if(!start) $("#pending").removeAttribute("d");
  const signals=personal.wireSignals?wireSignals(next.wires,frame,nets):"";
  if(next===scene && scene.overview && scene.selected===selected && rendered?.signals===signals) return;
  scene=next;
  scene.selected=selected;
  board.classList.toggle("overview",scene.overview);
  const out=draw(scene,selected,frame,nets,start,atCursor,multi,signals);
  out.signals=signals;
  endpoints=out.endpoints;
  const active=board.contains(document.activeElement)?document.activeElement.dataset:null;
  // A switch or a solver reply normally changes only a few symbols. Keep
  // unchanged SVG nodes (and their keyboard focus) in place.
  const layer=$("#parts");
  if(rendered?.terminals!==out.terminals || rendered.parts.length!==out.parts.length) {
    layer.innerHTML=out.parts.join("")+out.terminals;
  } else {
    out.parts.forEach((markup,i)=>{
      if(markup!==rendered.parts[i]) layer.children[i].outerHTML=markup;
    });
    if(!start) layer.querySelector(".candidate")?.classList.remove("candidate");
  }
  const replaced=rendered?.wires!==out.wires;
  if(replaced) $("#wires").innerHTML=out.wires;
  // Preserve wire focus and pointer targets while the simulation advances.
  const previous=replaced?"":rendered.signals;
  if(!scene.overview && signals!==previous) {
    const wires=$("#wires").children;
    for(let i=0;i<wires.length;i++) {
      if(signals[i]===previous[i]) continue;
      const el=wires[i],level=signals[i];
      if(level) el.dataset.signal=level;
      else delete el.dataset.signal;
      el.setAttribute("aria-label","배선 "+el.dataset.wire+(level?" · 신호 "+level:""));
    }
  }
  rendered=out;
  for(const el of layer.querySelectorAll(".fault")) el.classList.remove("fault");
  if(faults.size) for(const el of layer.querySelectorAll("[data-part]")) {
    if(faults.has(el.dataset.part)) el.classList.add("fault");
  }
  if (active) for (const kind of ["part","wire","pin"]) {
    if (active[kind]) board.querySelector(`[data-${kind}="${active[kind]}"]`)?.focus({preventScroll:true});
  }
  $("#empty-board").hidden=doc.parts.length!==0;
}
function scopeProbe(item) {
  if(storageTypes.includes(item?.type)) {
    const def=catalog[item.type],index=$("#device-pin")?.value??def.output;
    const id=item.id+":"+index;
    return {id,a:id,label:item.id+" · "+def.leads[index]};
  }
  if(item?.type==="chip") {
    const port=item.ports[$("#chip-signal")?.value]??item.ports[0];
    return port && {id:item.id,label:item.id+" · "+port.name,a:port.pin};
  }
  if(item?.type==="repeat" && frame)
    return {...item,id:resolvePath(frame,bankPath(item,position)),label:item.id+" · "+position};
  return item??doc.parts.find(p=>p.type==="capacitor"||p.type==="pulse"||p.type==="clock");
}
function readings() {
  const active=timed?clock.playing || clock.pending:running;
  sound(buzzers,timed && (clock.stopped || clock.reviewing && !clock.playing)?null:frame,nets);
  if(doc.face?.length || watch) partIndex??=new Map(doc.parts.map(p=>[p.id,p]));
  updateFace(doc.face??[],partIndex,frame,nets,atCursor,watch);
  const item=atCursor(selection());
  const hold=$("#fields [data-hold]");
  if(hold && item?.type==="button") {
    hold.setAttribute("aria-pressed",item.bit);
    hold.textContent=item.id+(item.bit?" · 눌림":" · 누르기");
  }
  // A pointer may have selected another bank between animation frames.
  if(item?.type==="repeat" && BigInt(position)>BigInt(item.count)) position="1";
  if(timed) {
    updateScope(scopeProbe(item),nets,problem);
    if(item?.bit!==undefined) {
      for(const button of $("#fields").querySelectorAll("[data-bit]")) {
        button.classList.toggle("chosen",item.bit===(button.dataset.bit==="1"));
      }
    }
  }
  const measurement=multi.size?"":metrics(item,frame,nets,active,problem,timed?clock.mode:undefined,position);
  if(measurement!==lastMeasurement) {
    $("#metrics").innerHTML=measurement;
    lastMeasurement=measurement;
  }
  $("#diagnostic").hidden=!problem;
  $("#diagnostic span").textContent=problem;
  const target=[...faults][0];
  $("#diagnostic button").hidden=!target;
  if(target) $("#diagnostic button").textContent=target+" 보기";
  const state=problem?"계산 오류":timed?clock.mode:!running?"정지됨":!doc.parts.length?"준비됨":frame?"실행 중":"계산 중";
  if($("#status").textContent!==state) $("#status").innerHTML='<em></em>'+state;
  $("#status").className=problem?"bad":frame&&active?"live":"";
  const label=timed && clock.stopped?"재시작":active?(timed?"일시정지":"정지"):"실행";
  const run=$("#run");
  run.disabled=timed && !clock.stopped && (!clock.trace || !!problem || clock.interrupt);
  if(run.getAttribute("aria-label")===label) return;
  run.innerHTML=icon(active?"pause":"play",17)+"<span>"+label+"</span>";
  run.title="시뮬레이션 "+label+" (Space)";
  run.setAttribute("aria-label",label);
  run.setAttribute("aria-pressed",String(active));
}
function relatedResistors(led) {
  const ends=[nets.get(led.id+":0"),nets.get(led.id+":1")].filter(n=>n && n!==nets.get("reference"));
  return doc.parts.filter(p=>(p.type==="resistor" || p.setting!==undefined) &&
    (ends.includes(nets.get(p.id+":0")) || ends.includes(nets.get(p.id+":1"))));
}
function paint() {
  const item=selection();
  $("#title").textContent=doc.name;
  document.title=doc.name+" · 회로 실험실 0.1";
  $("#counts").textContent=`부품 ${doc.parts.length}개   ·   배선 ${doc.wires.length}개`;
  if(item?.type==="repeat") {
    try {rowIndex(position,item.count);} catch {position="1";}
  } else position="1";
  const chosen=multi.size?currentSheet().parts.filter(p=>multi.has(p.id)):[];
  personal.apply(!!doc.face?.length);
  const adjacent=item?.type==="led"?relatedResistors(item):[];
  $("#fields").innerHTML=multi.size?bulkFields(chosen):fields(item,position,adjacent,personal.explain);
  const why=$("#why");
  if(why) why.ontoggle=()=>{if(why.isConnected && why.open!==personal.explain) personal.rememberExplanation(why.open);};
  if(!multi.size && item?.type && !["chip","repeat","ground","junction"].includes(item.type))
    $("#fields").insertAdjacentHTML("beforeend",`<button class="pin-reading" data-cmd="pin">${watch===item.id?"측정 고정 해제":"측정값 고정"}</button>`);
  if(item?.type && !scope) $("#fields").insertAdjacentHTML("beforeend",`<div class="edit-actions">
    <button data-cmd="package">${icon("chip",16)}칩으로 묶기</button>
    <button data-cmd="copy">복사</button><button data-cmd="cut">잘라내기</button>
    ${clipboard?'<button data-cmd="paste">붙여넣기</button>':""}</div>`);
  const chip=doc.groups?.find(g=>g.id===scope);
  const bar=$("#context-bar");
  bar.hidden=!chip && !trail.length && !multi.size && mode!=="multi" && item?.type!=="chip";
  bar.innerHTML=(chip || trail.length?'<button data-cmd="back">← 돌아가기</button>':"")+
    (chip?`<span>${esc(chip.name)} · ${chip.id}</span>`:multi.size || mode==="multi"?
      `<span>${ids().length}개 선택</span><button data-cmd="package" ${item?.type?"":"disabled"}>칩으로 묶기</button>`:
      item?.type==="chip"?'<button data-cmd="enter-chip">내부 보기</button><button data-cmd="unpack">칩 풀기</button>':"");
  if(chip?.ports.length) {
    const jump=document.createElement("select");
    jump.setAttribute("aria-label","내부 핀 찾기");
    jump.add(new Option("핀 찾기",""));
    for(const port of chip.ports) jump.add(new Option(port.name+" · "+port.pin,owner(port.pin)));
    jump.onchange=()=>{if(jump.value) locate(doc.parts.find(p=>p.id===jump.value));};
    bar.append(jump);
  }
  $("#properties").classList.toggle("no-item",!item);
  const wiring=start?"연결할 두 번째 단자를 누르세요.":"연결할 첫 번째 단자를 누르세요.";
  const guide=$("#wiring-guide");
  guide.hidden=!doc.parts.length || (!start && mode!=="wire");
  guide.querySelector("span").textContent=wiring;
  $("#hint").textContent=mode==="hand"?"캔버스를 끌어 이동하세요.":item?.type==="resistor"?"저항값을 바꿔 전류의 변화를 확인하세요.":doc.parts.some(p=>p.type==="switch")?"스위치를 눌러 LED의 반응을 확인하세요.":"부품을 선택해 속성과 측정값을 확인하세요.";
  for(const b of $("#tools").querySelectorAll("button")) {
    const cmd=b.dataset.cmd;
    if(["select","multi","hand","wire"].includes(cmd)) b.setAttribute("aria-pressed",String(mode===cmd));
    else b.disabled=cmd==="undo"?!past.length:cmd==="redo"?!future.length:cmd==="delete"?!item:!item?.type;
  }
  board.dataset.tool=mode;
  renderBoard(); readings();
}
const failures={
  WORKER_FAILURE:"계산 엔진이 응답하지 않습니다. 회로를 파일로 저장한 뒤 다시 시도하세요.",
  VOLTAGE_CONFLICT:"전압 조건이 충돌합니다. 전원 양단이 직접 연결됐는지 확인하세요.",
  SINGULAR_NETWORK:"계산할 수 없는 연결입니다. 배선과 저항값을 확인하세요.",
  NON_CONVERGENCE:"출력이 안정되지 않습니다. 되먹임 연결을 확인하세요.",
  PULSE_RESOLUTION:"펄스 주파수는 양수이고 반 주기가 1 ns 이상이어야 합니다.",
  ZERO_CAPACITANCE:"0 F는 계산할 수 없습니다. 정전 용량을 바꿔 주세요.",
  UNKNOWN_CAPACITOR_STATE:"커패시터의 두 단자 연결과 초기 전압을 확인하세요.",
  NUMBER_RANGE:"계산 범위를 벗어났습니다. 입력값은 유지됩니다.",
  INVALID_NUMBER:"숫자 형식을 확인하세요.", INVALID_UNIT:"단위를 확인하세요.",
  UNBALANCED_CURRENT:"전류 계산 오차가 큽니다. 부품값을 확인하세요.",
};
const runner=createRunner(Solver,(result,error,compact)=>{
  frame=result;
  if(timed && result) clock.ready(result,doc.parts.map(p=>p.type==="button"?{...p,bit:contacts.held.has(p.id)}:p),compact);
  if(error) {
    if(timed) clock.halt();
    const ids=new Set([error.part,...(error.parts??[])]);
    // A shared net includes healthy loads. Prefer the solver's specific
    // branch and only fall back to connected terminals for net-only errors.
    if(!error.part && !error.parts?.length) {
      const nodes=new Set(error.nets??[error.net]);
      for(const [pin,node] of nets) if(nodes.has(node) && pin!=="reference") ids.add(pin.split(":")[0]);
    }
    faults=new Set(doc.parts.filter(p=>ids.has(p.id)).map(p=>p.id));
    const affected=[...faults].slice(0,3).join(", ")+(faults.size>3?` 외 ${faults.size-3}개`:"");
    problem=(affected?affected+" · ":"")+(failures[error.code]||"회로를 계산할 수 없습니다. 연결을 확인하세요.");
    notice();
  } else if(Object.values(frame.parts).some(p=>p.overRating)) notice("LED 정격 전류 20 mA를 초과했습니다.");
  renderBoard(); readings();
},frames=>clock.receive(frames),ns=>clock.complete(ns));
function simulate() {
  frame=null;problem="";faults.clear();notice();
  clock.reset();
  buzzers=doc.parts.filter(p=>p.type==="buzzer");
  if(watch && !doc.parts.some(p=>p.id===watch)) watch=null;
  timed=doc.parts.some(p=>p.type==="capacitor"||p.type==="pulse"||p.type==="clock");
  $("#timeline").hidden=!timed;
  const source=doc.parts.find(p=>p.type==="clock");
  for(const btn of document.querySelectorAll('[data-cmd="cycle"],[data-cmd="cycles"]')) {
    btn.hidden=!source;
    if(source) btn.title=source.id+" 주파수 기준";
  }
  if ((!timed && !running) || !doc.parts.length) {
    runner.stop();nets=new Map();return;
  }
  const {model,nets:map}=netlist(doc,String(++rev),contacts.held);
  nets=map;
  runner.run(model);
}
function commit(before,compute=true) {
  invalidate();
  past.push(historyEntry(doc,before)); future=[]; start=null;
  saveLocal();
  if (compute) simulate();
  paint();
}
function change(edit,compute=true) {
  const before=snapshot();
  edit(); commit(before,compute);
}
function historyStep(undo) {
  const from=undo?past:future;
  if(!from.length) return;
  const previous=from.pop();
  const next=historyDocument(doc,previous);
  (undo?future:past).push(historyEntry(next,{doc,view:localView()}));
  // Do not mutate objects still referenced by queued saves or redo entries.
  setProject(structuredClone(next),previous.view);
  start=null;
  simulate(); saveLocal(); paint();
}
function view() {
  const {x,y,k}=camera;
  const tx=board.clientWidth/2-x*k,ty=board.clientHeight/2-y*k;
  $("#world").setAttribute("transform",`translate(${tx} ${ty}) scale(${k})`);
  const dot=k<0.65?32:16;
  $("#dots").setAttribute("patternTransform",`translate(${tx-1} ${ty-1}) scale(${dot*k/16})`);
  $("#percent").textContent=(k<.01?"<1":Math.round(k*100))+"%";
  if(geometry && geometry.windowAt(camera,board.clientWidth,board.clientHeight)!==scene) renderBoard();
}
function fit() {
  autoFit=true;
  const parts=currentSheet().parts;
  let minX=parts[0]?.x??0,minY=parts[0]?.y??0,maxX=minX,maxY=minY;
  for (const part of parts) {
    const {x,y}=part;
    const extra=part.type==="chip"?Math.max(0,chipHeight(part)-40):0;
    const w=part.rotation%2?extra:0,h=part.rotation%2?0:extra;
    minX=Math.min(minX,x-w);maxX=Math.max(maxX,x+w);
    minY=Math.min(minY,y-h);maxY=Math.max(maxY,y+h);
  }
  const w=maxX-minX+228,h=maxY-minY+166;
  // In landscape the waveform and controls can leave less vertical room
  // than the usual toolbar margin. Keep a usable fraction of the canvas.
  const available=Math.max(board.clientHeight*.45,board.clientHeight-155);
  const k=Math.min(1.22,(board.clientWidth-(mobile.matches?10:36))/w,available/h);
  const scale=k<.05?Math.max(1e-14,k):Math.floor(k*100)/100;
  camera={x:(minX+maxX)/2,y:(minY+maxY)/2+8,k:doc.parts.length?scale:1};
  view();
}
function world(e) {
  const b=board.getBoundingClientRect();
  return {x:(e.clientX-b.left-b.width/2)/camera.k+camera.x,y:(e.clientY-b.top-b.height/2)/camera.k+camera.y};
}
const clampZoom=k=>Math.min(4,Math.max(Math.min(camera.k,.05),k));
function zoom(k,e) {
  const p=e?world(e):camera;
  k=clampZoom(k);
  const ratio=camera.k/k;
  camera={x:p.x-(p.x-camera.x)*ratio,y:p.y-(p.y-camera.y)*ratio,k};
  autoFit=false; view();
}
function panel(side) {
  if(side==="properties" && bottomInspector.matches) {
    main.classList.toggle("collapse-inspector");
  } else if(mobile.matches) main.dataset.panel=main.dataset.panel===side?"":side;
  else main.classList.toggle("hide-"+side);
}
function findPart({focus=true}={}) {
  main.classList.remove("hide-library");
  if(mobile.matches) main.dataset.panel="library";
  if(focus) $("#search").focus({preventScroll:true});
}
function chooseTool(t) {start=null;mode=t;paint();}
function add(type,point) {
  if(scope) return topologyNotice();
  const id=newId(catalog[type].ref);
  const p=make(type,id,point?.x??camera.x,point?.y??camera.y);
  if(!point) {
    const free=(x,y)=>!currentSheet().parts.some(b=>Math.abs(b.x-x)<144 && Math.abs(b.y-y)<112);
    let n=1;
    const base={...p};
    while(!free(p.x,p.y)) {
      const ring=Math.ceil(n/8), a=-n*Math.PI/4;
      p.x=grid(base.x+ring*256*Math.cos(a));p.y=grid(base.y+ring*208*Math.sin(a));n++;
    }
  }
  mode="select"; main.dataset.panel="";
  change(()=>{
    select([id]); doc.parts.push(p);invalidate();
    if (!point || Math.abs(p.x-camera.x)*camera.k>board.clientWidth/2-50) fit();
  });
}
function connect(pin) {
  if(scope) return topologyNotice();
  if (!start) {start=pin;select([]);paint();return;}
  const loop=owner(start)===owner(pin) && doc.groups?.find(g=>g.id===owner(pin));
  const a=physical(doc,start),b=physical(doc,pin);
  start=null;
  if(a===b || doc.wires.some(w=>(w.a===a&&w.b===b)||(w.b===a&&w.a===b))) {paint();return;}
  change(()=>{
    // Keep an exterior loop visible and removable when two pins on the
    // same package are joined. A direct link would be hidden inside it.
    if(loop) {
      const joint=make("junction",newId("J"),loop.x+160,loop.y+96);
      doc.parts.push(joint);
      doc.wires.push({id:newId("W"),a,b:joint.id+":0"});
      selected=newId("W");
      doc.wires.push({id:selected,a:joint.id+":0",b});
    } else {
      selected=newId("W");
      doc.wires.push({id:selected,a,b});
    }
  });
}
function setBit(part,bit) {
  if(!timed || !clock.trace || clock.stopped || problem) return change(()=>{part.bit=bit;});
  if(clock.reviewing || clock.playing && clock.replay) {
    notice("기록 끝으로 이동하거나 초기화한 뒤 입력을 바꾸세요.");
    paint();return;
  }
  change(()=>{part.bit=bit;clock.input(part);},false);
}
function activate(id,selectOnly=false) {
  if(mode==="multi" && currentSheet().parts.some(p=>p.id===id)) return toggle(id);
  select([id]);
  const p=selection();
  if(!selectOnly && p?.bit!==undefined) setBit(p,!p.bit);
  else paint();
}
function topologyNotice() {notice("배선이나 구성을 바꾸려면 돌아가서 칩을 풀어 주세요.");}
function remove() {
  if(!selected) return;
  if(scope) return topologyNotice();
  change(()=>{removeParts(doc,multi.size?[...multi]:[selected]);select([]);});
}
function place(bundle,dx,dy) {
  change(()=>{
    const copied=insert(doc,bundle,dx,dy);
    select(copied);mode="select";main.dataset.panel="";invalidate();
    spacing={ids:copied.join(),dx,dy};
    fit();
  });
}
function paste(bundle) {
  if(scope) return topologyNotice();
  if(!bundle) return notice("먼저 부품을 복사하세요.");
  const incoming=project(bundle).parts,origin=center(incoming);
  const dx=grid(camera.x-origin.x);
  let dy=grid(camera.y-origin.y);
  const items=currentSheet().parts;
  if(items.length) {
    const bottom=items.reduce((n,p)=>Math.max(n,p.y),-Infinity);
    const top=incoming.reduce((n,p)=>Math.min(n,p.y),Infinity);
    if(incoming.length>1 || items.some(p=>Math.abs(p.x-origin.x-dx)<208 && Math.abs(p.y-origin.y-dy)<144)) {
      dy=bottom-top+176;
    }
  }
  openPlacement(modal,currentSheet(),bundle,dx,dy,(x,y)=>place(bundle,x,y));
}
function duplicate() {
  const list=ids();
  if(!list.length) return;
  const bundle=extract(doc,list);
  const parts=project(bundle).parts;
  const repeat=spacing?.ids===list.join();
  const height=parts.reduce((v,p)=>Math.max(v,p.y),-Infinity)-parts.reduce((v,p)=>Math.min(v,p.y),Infinity);
  place(bundle,repeat?spacing.dx:0,repeat?spacing.dy:height+160);
}
function fold() {
  const chosen=new Set(ids());
  if(!chosen.size) return notice("칩에 넣을 부품을 선택하세요.");
  packageDialog(modal,doc,currentSheet().parts.filter(p=>chosen.has(p.id)),({ids,name,ports})=>{
    change(()=>{
      const group=packageParts(doc,ids,name,ports);
      mapChipPorts(nets,group); // Folding preserves the existing simulation.
      select([group.id]);mode="select";main.dataset.panel="";
    },false);
  });
}
function refreshShelf() {showShelf($("#search").value,paste);}
// Keep the download path available even if file permissions are denied.
$("#save-as").hidden=typeof window.showSaveFilePicker!=="function";
async function saveAs() {
  const name=doc.name+".json",json=JSON.stringify(doc,null,2);
  let stream;
  try {
    const handle=await window.showSaveFilePicker({
      suggestedName:name,types:[{description:"회로 파일",accept:{"application/json":[".json"]}}],
    });
    stream=await handle.createWritable();
    await stream.write(json);
    await stream.close();
    notice("선택한 파일에 회로를 저장했습니다.");
  } catch(error) {
    await stream?.abort().catch(()=>{});
    notice(error.name==="AbortError"?"파일 저장이 취소됐습니다.":"파일 저장을 완료하지 못했습니다. 저장 버튼으로 내려받으세요.");
  }
}
function save() {
  download(doc.name+".json",JSON.stringify(doc,null,2),"application/json");
  notice("회로 파일 다운로드를 시작했습니다.");
}
function modal(title,html,action) {
  $("#dialog h2").textContent=title;
  $("#content").innerHTML=html;
  dialog.returnValue="";
  dialog.onclose=()=>{
    if (dialog.returnValue==="ok") action?.();
    dialog.onclose=null;
    $("#content").replaceChildren();
  };
  dialog.showModal();
}
function loadCircuit(next,layout) {
  personal.reset();
  mode="select";main.dataset.panel="";
  change(()=>setProject(next,layout));
}
function locate(item) {
  if(document.body.dataset.view==="work") personal.show("both",true);
  let target=parentOf(doc,item.type?item.id:owner(item.a));
  if(!item.type) {
    const parents=new Set();
    for(let id=parentOf(doc,owner(item.b));id;id=parentOf(doc,id)) parents.add(id);
    while(target && !parents.has(target)) target=parentOf(doc,target);
  }
  if(target!==scope) {
    trail.push(viewState());scope=target;invalidate();
  }
  select([item.id]);start=null;mode="select";main.dataset.panel="";
  geometry??=layout(currentSheet());
  const {x,y}=item.type?item:geometry.endpoints.get(selection().a);
  camera={x,y,k:Math.max(1,camera.k)};
  autoFit=false;view();paint();
  board.querySelector(`[data-${item.type?"part":"wire"}="${selected}"]`)?.focus({preventScroll:true});
}
function searchProject() {
  const items=all();
  let first;
  modal("회로에서 찾기",`<input class="lab-field" id="locate" type="search" aria-label="부품 이름 또는 번호, 배선 번호" placeholder="부품 이름 또는 번호, 배선 번호">
    <div id="matches"></div><button class="lab-button" data-kind="primary" value="ok">첫 결과로 이동</button>`,()=>{if(first) locate(first);});
  const input=$("#locate"),list=$("#matches");
  function search() {
    const query=input.value.trim().toLowerCase();
    const matches=items.filter(p=>p.id.toLowerCase().includes(query) ||
      titleOf(p).toLowerCase().includes(query) || p.ports?.some(port=>port.name.toLowerCase().includes(query)));
    const exact=matches.findIndex(p=>p.id.toLowerCase()===query);
    if(exact>0) matches.unshift(...matches.splice(exact,1));
    first=matches[0];
    list.textContent=!matches.length?"일치하는 항목이 없습니다.":matches.length>20?
      `상위 20개 표시 · 전체 ${matches.length}개. 번호를 입력해 범위를 좁히세요.`:`검색 결과 ${matches.length}개`;
    list.nextElementSibling.disabled=!first;
    for(const item of matches.slice(0,20)) {
      const button=document.createElement("button");
      button.type="button";
      button.textContent=item.id+" · "+titleOf(item);
      button.onclick=()=>{dialog.close();locate(item);};
      list.append(button);
    }
    list.scrollTop=0;
  }
  input.oninput=search;search();input.focus();
}
function experiments(file) {
  exportDialog(modal,{doc,frame,nets,problem,item:timed?scopeProbe(selection()):selection(),held:contacts.held,
    trace:timed?clock.trace:null,cursor:timed?clock.cursor:0,
    busy:timed && (clock.pending || clock.playing)},Solver,file);
}
function command(cmd) {
  const p=selection();
  if(scope && ["package","duplicate","paste","cut","delete","unpack","wire"].includes(cmd)) return topologyNotice();
  switch(cmd) {
    case "library": case "properties": return panel(cmd);
    case "select": case "wire": case "hand": return chooseTool(cmd);
    case "multi":return chooseTool(mode==="multi"?"select":"multi");
    case "all":select(currentSheet().parts.map(p=>p.id));return chooseTool("select");
    case "commands":return keys.open();
    case "package":return fold();
    case "enter-chip":if(p?.type==="chip" && !multi.size) enterChip(p.id);break;
    case "back":return goBack();
    case "unpack":
      if(p?.type==="chip" && !multi.size) {
        change(()=>{select(unpack(doc,p.id));mode="select";},false);
        if(autoFit) fit();
      }
      break;
    case "cpu":
      loadCircuit(examples.cpu());
      notice("실행 후 A 또는 B를 누르세요. 일시정지 중에는 버튼을 누른 뒤 3주기를 진행하세요.");
      break;
    case "export":return experiments();
    case "bell":
      loadCircuit(examples.bell());
      notice("버튼을 놓을 때 부저가 X입니다. R1의 두 단자를 확인하세요.");
      break;
    case "preferences":return personal.configure(modal,!!doc.face?.length,renderBoard);
    case "pin":
      watch=watch===p.id?null:p.id;
      paint();return;
    case "face":
      return faceDialog(modal,doc,list=>change(()=>{
        if(list.length) {doc.face=list;personal.show("both",true);}
        else delete doc.face;
      },false));
    case "keep-chip":
      if(p?.type==="chip" && !multi.size) {
        try {keepChip(doc,p.id);refreshShelf();notice("부품함의 내 칩에 저장했습니다.");}
        catch {notice("내 칩을 저장하지 못했습니다. 회로를 파일로 보관하세요.");}
      }
      break;
    case "copy":case "cut":
      if(!p?.type) return;
      clipboard=extract(doc,ids());
      if(cmd==="cut") remove();else paint();
      notice("내부 배선을 포함해 복사했습니다. Ctrl+V로 붙여넣으세요.");break;
    case "paste":return paste(clipboard);
    case "cancel-wire":return chooseTool("select");
    case "find-part":return findPart({focus:!mobile.matches && !matchMedia("(pointer:coarse)").matches});
    case "rotate": if(p?.type) change(()=>rotateParts(doc,ids()),false); break;
    case "duplicate": if(p?.type) duplicate(); break;
    case "delete": remove(); break;
    case "undo":case "redo": historyStep(cmd==="undo"); break;
    case "in":case "out":zoom(camera.k*(cmd==="in"?1.2:1/1.2));break;
    case "actual":zoom(1);break;
    case "fit":fit();break;
    case "save-as":return saveAs();
    case "save":case "backup":save();break;
    case "retry":saveLocal();break;
    case "dismiss":displayStorage();break;
    case "fault": {
      const target=doc.parts.find(p=>faults.has(p.id));
      if(target) locate(target);
      break;
    }
    case "previous": {
      const record=previousRecord();
      if(record) {
        loadCircuit(structuredClone(record.doc),record.view);
        notice("이전 저장본을 열었습니다. 실행 취소로 돌아갈 수 있습니다.");
      }
      break;
    }
    case "open":$("#file").click();break;
    case "locate":return searchProject();
    case "button":case "divider":case "light":case "mixed":case "repeat":case "rc":case "pulse":case "blank":case "led":case "logic":loadCircuit(examples[cmd]());notice("실행 취소로 이전 회로로 돌아갈 수 있습니다.");break;
    case "close":dialog.close("cancel");break;
    case "help":modal("사용법과 단축키",shortcuts(keys.label));break;
    case "rename":
      modal("회로 이름",`<input id="rename" class="lab-field" value="${esc(doc.name)}" required><button class="lab-button" data-kind="primary" value="ok">변경</button>`,()=>{
        const name=$("#rename").value.trim();
        if (name) change(()=>{doc.name=name;},false);
      });
      $("#rename").select();break;
    case "run":
      if(!timed) {running=!running;simulate();paint();}
      else if(clock.stopped) {simulate();paint();}
      else if(!$("#run").disabled) {
        if(clock.playing || clock.pending) clock.pause();
        else clock.play();
      }
      break;
    case "cycle":case "cycles": {
      const source=doc.parts.find(p=>p.type==="clock");
      const delta=Math.round((cmd==="cycle"?1e9:3e9)/Number(quantity(source.value+"Hz","Hz")));
      if(!Number.isSafeInteger(clock.cursor+delta) || delta<1) return notice("클록 주기를 확인하세요.");
      clock.step(delta);break;
    }
    case "step":clock.step(Math.round(parseFloat($("#increment").value)*1e6));break;
    case "stop-time":contacts.clear();runner.stop();clock.stop();break;
    case "reset-time":simulate();paint();break;
    case "replay":clock.play(true);break;
    case "scope":
      $("#scope").hidden=!$("#scope").hidden;
      $('[data-cmd="scope"]').setAttribute("aria-expanded",String(!$("#scope").hidden));
      readings();break;
  }
}

function editValue(input) {
  if (!input) return;
  const part=selection(),key=input.id;
  const unit=key==="value"?catalog[part.type].unit:"V";
  try {
    const value=checkedValue(input.value,unit);
    if (value!==part[key]) change(()=>{part[key]=value;});
    else paint();
  } catch {
    $("#error").textContent=`숫자와 단위를 확인하세요. 현재 적용값은 ${part[key]} ${unit}입니다.`;
    input.setAttribute("aria-invalid","true");
    input.focus();
  }
}
// A click on a preset should not be lost when the input blurs and is rebuilt.
$("#fields").addEventListener("pointerdown",e=>{
  if (e.target.closest("[data-preset]")) e.preventDefault();
});
$("#fields").addEventListener("keydown",e=>{
  if(e.key==="Enter" && !e.isComposing && e.target.id==="caption") {
    e.preventDefault();e.target.blur();
  }
  if(e.key==="Enter" && !e.isComposing && e.target.matches("#property input")) {
    e.preventDefault();editValue(e.target);
  }
});
function choosePosition(value) {
  const bank=selection();
  try {rowIndex(value,bank.count);}
  catch {$("#bank-error").textContent="1부터 반복 개수 사이의 정수를 입력하세요.";return;}
  position=value;paint();
}
$("#fields").addEventListener("submit",e=>{
  e.preventDefault();
  if(e.target.id==="bulk") {
    const parts=currentSheet().parts.filter(p=>multi.has(p.id));
    let patch;
    try {patch=bulkPatch(e.target,parts);}
    catch {$("#error").textContent="입력한 값과 단위를 확인하세요. 변경하지 않았습니다.";return;}
    if(Object.keys(patch).length) change(()=>{for(const p of parts) Object.assign(p,patch);});
    return;
  }
  if(e.target.id==="goto-bank") return choosePosition($("#bank-position").value.trim());
  if(e.target.id==="resize-bank") {
    const bank=selection(),count=$("#bank-count").value.trim();
    try {bankSettings({...bank,count});}
    catch {
      $("#bank-error").textContent="양의 정수를 입력하세요. 개별 변경 위치보다 작게 줄일 수 없습니다.";
      return;
    }
    if(count!==bank.count) change(()=>{bank.count=count;});
    else paint();
    return;
  }
  editValue(e.target.querySelector("input:focus"));
});
$("#fields").addEventListener("change",e=>{
  if(e.target.matches("#chip-signal,#device-pin")) return readings();
  const part=selection(),field=e.target;
  if(field.id==="caption") {
    const label=field.value.trim();
    if(label===(part.caption??"")) {field.value=label;return;}
    return change(()=>{
      if(label) part.caption=label;
      else delete part.caption;
    },false);
  }
  if(field.id==="gate-model") return change(()=>{part.type=field.value;});
  if(field.id==="seed") return change(()=>{part.seed=Number(field.value);});
  if(field.dataset.word!==undefined) {
    const i=Number(field.dataset.word),scroll=$("#properties").scrollTop;
    change(()=>{part.words=part.words.with(i,Number(field.value));});
    $("#rom-table").open=true;
    $("#properties").scrollTop=scroll;
    $(`[data-word="${i}"]`).focus({preventScroll:true});
    return;
  }
  if(e.target.matches("#property input")) return editValue(e.target);
  const bank=selection(),model=e.target.value;
  if(e.target.id==="bank-default") change(()=>{bank.model=model;});
  if(e.target.id==="bank-override") change(()=>{
    const index=rowIndex(position,bank.count);
    const edits=bank.overrides.filter(edit=>edit.index!==index);
    if(model) edits.push({index,model});
    bank.overrides=edits;
  });
});
$("#file").onchange=async e=>{
  const file=e.target.files[0]; e.target.value="";
  if(!file) return;
  try {
    const data=JSON.parse(await file.text());
    if(data.format==="lab-book/1") return experiments(data);
    loadCircuit(restore(data));notice("회로를 열었습니다.");
  }
  catch {notice("회로 파일을 읽을 수 없습니다. 현재 회로를 유지합니다.");}
};
function menu(open) {
  if(open) refreshRecoveryMenu();
  $("#menu").hidden=!open;
  $("#project").setAttribute("aria-expanded",String(open));
}
document.addEventListener("click",e=>{
  if(e.target.closest("#project")) {menu($("#menu").hidden);return;}
  menu(false);
  const b=e.target.closest("button");
  if(!b) return;
  if(b.dataset.cmd) command(b.dataset.cmd);
  if(b.dataset.control) {
    const part=doc.parts.find(p=>p.id===b.dataset.control);
    setBit(part,!part.bit);
  }
  if(b.dataset.related) {
    locate(doc.parts.find(p=>p.id===b.dataset.related));
    main.classList.remove("hide-properties","collapse-inspector");
    if(mobile.matches && !bottomInspector.matches) main.dataset.panel="properties";
    $("#properties").scrollTop=0;
    $("#fields input")?.focus({preventScroll:true});
  }
  if(b.dataset.find) locate(doc.parts.find(p=>p.id===b.dataset.find));
  if(b.dataset.position) choosePosition(b.dataset.position);
  if(b.dataset.preset) change(()=>{selection().value=b.dataset.preset;});
  if(b.dataset.bit!==undefined) setBit(selection(),b.dataset.bit==="1");
});
$("#view-mode").onchange=e=>personal.show(e.target.value,!!doc.face?.length);
$("#watch").onclick=()=>locate(doc.parts.find(p=>p.id===watch));
$("#unpin").onclick=()=>{watch=null;paint();};
document.addEventListener("input",e=>{
  if(e.target.dataset.adjust) {
    const label=e.target.parentElement;
    label.style.setProperty("--setting",e.target.value);
    label.querySelector("output").textContent=e.target.value+"%";
  }
});
document.addEventListener("change",e=>{
  const id=e.target.dataset.adjust;
  if(!id) return;
  const part=doc.parts.find(p=>p.id===id);
  const value=Number(e.target.value);
  if(part.setting===value) return;
  const focused=document.activeElement===e.target;
  const area=e.target.closest("#front")?"#front":"#fields";
  change(()=>{part.setting=value;});
  if(focused) $(area+` [data-adjust="${id}"]`)?.focus({preventScroll:true});
});
$("#run").onclick=()=>command("run");
$("#search").oninput=e=>{$("#catalog").innerHTML=library(e.target.value);refreshShelf();};

for(const el of document.querySelectorAll("i[data-icon]")) el.outerHTML=icon(el.dataset.icon);
$("#tools").innerHTML=toolButtons;
const keys=commandKeys(modal,command,notice);
refreshShelf();
$("#catalog").innerHTML=library("");
for(const b of document.querySelectorAll("button[title]")) b.setAttribute("aria-label",b.title);

// The circuit stays at the same point between both fingers while the view changes.
const touches=new Map();
let pinch=null;
let firstTouch=null;
function touchPair() {
  const [a,b]=touches.values();
  return {
    clientX:(a.clientX+b.clientX)/2,
    clientY:(a.clientY+b.clientY)/2,
    distance:Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)),
  };
}
function startPinch() {
  const pair=touchPair();
  pinch={anchor:world(pair),scale:camera.k,distance:pair.distance};
}
function beginTouch(e) {
  if(pointer && !touches.size) return true;
  board.setPointerCapture(e.pointerId);
  touches.set(e.pointerId,e);
  if(touches.size===1) {
    firstTouch={selected,start,position,multi};
    return false;
  }
  if(touches.size===2) {
    if(pointer) contacts.release(pointer.id);
    // A second finger can arrive after a component drag or a wire preview began.
    if(pointer?.before) {doc=pointer.before.doc;invalidate();}
    pointer=null;
    selected=firstTouch.selected;multi=firstTouch.multi;hideBox();
    position=firstTouch.position;
    start=firstTouch.start;
    $("#pending").removeAttribute("d");
    paint();
    startPinch();
    board.classList.add("moving");
  }
  return true;
}
function moveTouch(e) {
  touches.set(e.pointerId,e);
  if(!pinch) return false;
  if(touches.size===2) {
    const pair=touchPair();
    const k=clampZoom(pinch.scale*pair.distance/pinch.distance);
    const b=board.getBoundingClientRect();
    camera={
      x:pinch.anchor.x-(pair.clientX-b.left-b.width/2)/k,
      y:pinch.anchor.y-(pair.clientY-b.top-b.height/2)/k,
      k,
    };
    autoFit=false;
    view();
  }
  return true;
}
function endTouch(e) {
  touches.delete(e.pointerId);
  if(!pinch) return false;
  if(touches.size>1) {
    startPinch();
  } else if(!touches.size) {
    pinch=null;
    board.classList.remove("moving");
  }
  // Ignore the remaining finger until it lifts so a pinch never toggles a switch.
  return true;
}

function targetAt(e) {
  const hit=document.elementFromPoint(e.clientX,e.clientY);
  const target=hit?.closest("[data-pin],[data-wire],[data-part]")?.dataset??{};
  if(e.pointerType!=="touch" || scene.overview || !board.contains(hit)) return target;
  // Keep a finger-sized target at normal zoom. Resolve close gate inputs by distance.
  const pt=world(e);
  let closest=null;
  let limit=22/camera.k;
  if(target.part && !start && mode==="select") {
    const part=currentSheet().parts.find(p=>p.id===target.part);
    if(part) limit=Math.min(limit,Math.hypot(part.x-pt.x,part.y-pt.y));
  }
  for(const {terminals} of scene.visible) for(const pin of terminals) {
    const distance=Math.hypot(pt.x-pin.x,pt.y-pin.y);
    if(distance<=limit) {
      closest=pin.key;
      limit=distance;
    }
  }
  return closest?{pin:closest}:target;
}
function hideBox() {$("#marquee").setAttribute("hidden","");}
function cancelPointer() {
  hideBox();
  if(pointer?.before) {doc=pointer.before.doc;invalidate();}
  pointer?.ghost?.remove();
  pointer=null;
  touches.clear();
  pinch=null;
  start=null;
  board.classList.remove("moving");
  paint();
}
function begin(e,action) {
  pointer={id:e.pointerId,x:e.clientX,y:e.clientY,action};
  e.preventDefault();
}
let dragged=false;
$("#catalog").onpointerdown=e=>{
  const b=e.target.closest("[data-add]");
  dragged=false;
  if(b && e.button===0 && e.pointerType!=="touch") {
    begin(e,"add");pointer.type=b.dataset.add;
  }
};
$("#catalog").onclick=e=>{
  const b=e.target.closest("[data-add]");
  if(b && !dragged) add(b.dataset.add);
  dragged=false;
};
board.onpointerdown=e=>{
  if(e.button===2 || ((pointer || touches.size) && e.pointerType!=="touch")) return;
  if(main.dataset.panel) {main.dataset.panel="";return;}
  if(e.pointerType==="touch" && beginTouch(e)) return;
  menu(false);board.focus({preventScroll:true});
  const {part,wire,pin}=targetAt(e);
  if(scene.overview && !space && mode!=="hand" && e.button===0) {
    begin(e,"pan");pointer.overview=true;
  } else if(space || mode==="hand" || e.button===1) {begin(e,"pan");if(space)space="pan";}
  else if(mode==="multi" || e.shiftKey && !start) {
    begin(e,"box");
    pointer.hit=part??pin?.split(":")[0];
    pointer.origin=world(e);
    pointer.extend=e.shiftKey;
  } else if(pin) {
    if(start && e.pointerType==="touch") {
      begin(e,"finish-wire");
      pointer.pin=pin;
    } else {
      begin(e,start?"done":"connect");
      connect(pin);
    }
  } else if(start) {begin(e,"pan");}
  else if(part && mode==="select") {
    begin(e,"part");
    if(selected!==part) position="1";
    if(!multi.has(part)) select([part]);
    if(selection()?.type==="button" && !multi.size) {
      if(e.pointerType!=="touch") board.setPointerCapture(e.pointerId);
      contacts.press(e.pointerId,part);
    }
    pointer.hit=part;
    pointer.selectOnly=!!e.target.closest(".io") && !e.target.closest(".symbol");
    pointer.ids=ids();
    pointer.dx=pointer.dy=0;
  } else if(wire) {
    begin(e,"done");select([wire]);paint();
  } else begin(e,"pan");
};
window.addEventListener("pointermove",e=>{
  if(touches.has(e.pointerId) && moveTouch(e)) return;
  if(start && pointer?.action!=="pan") {
    const a=endpoints.get(start);
    const pin=targetAt(e).pin;
    board.querySelector(".candidate")?.classList.remove("candidate");
    if(pin && pin!==start) board.querySelector(`[data-pin="${pin}"]`)?.classList.add("candidate");
    const b=endpoints.get(pin)||{...world(e),vertical:!a.vertical};
    $("#pending").setAttribute("d",pathOf(route(a,b)));
  }
  if(!pointer || e.pointerId!==pointer.id) return;
  const d=pointer, dx=e.clientX-d.x,dy=e.clientY-d.y;
  if(!d.moved && Math.hypot(dx,dy)<(e.pointerType==="touch"?9:5)) return;
  d.moved=true;
  if(d.action==="add") {
    dragged=true;
    if(!d.ghost) {
      d.ghost=document.createElement("div");
      d.ghost.className="ghost";
      d.ghost.textContent=catalog[d.type].name;
      document.body.appendChild(d.ghost);
    }
    d.ghost.style.transform=`translate(${e.clientX+8}px,${e.clientY+10}px)`;
  } else if(d.action==="box") {
    const here=world(e),box=$("#marquee");
    d.box={x:Math.min(here.x,d.origin.x),y:Math.min(here.y,d.origin.y),
      width:Math.abs(here.x-d.origin.x),height:Math.abs(here.y-d.origin.y)};
    box.removeAttribute("hidden");
    for(const [key,v] of Object.entries(d.box)) box.setAttribute(key,v);
  } else if(d.action==="part") {
    contacts.release(d.id);
    d.before??=snapshot();
    const x=grid(dx/camera.k),y=grid(dy/camera.k);
    moveParts(doc,d.ids,x-d.dx,y-d.dy);
    d.dx=x;d.dy=y;
    for(const p of currentSheet().parts) if(multi.size?multi.has(p.id):p.id===selected) geometry.move(p);
    renderBoard();
  } else if(d.action==="pan") {
    camera.x-=dx/camera.k;camera.y-=dy/camera.k;
    d.x=e.clientX;d.y=e.clientY;autoFit=false;
    board.classList.add("moving");view();
  }
});
window.addEventListener("pointerup",e=>{
  if(touches.has(e.pointerId) && endTouch(e)) return;
  if(!pointer || e.pointerId!==pointer.id) return;
  const d=pointer; pointer=null;
  board.classList.remove("moving");
  if(d.action==="add") {
    d.ghost?.remove();
    if(d.moved && document.elementFromPoint(e.clientX,e.clientY)?.closest("#board")) add(d.type,world(e));
  }
  if(d.action==="finish-wire" || d.action==="connect") {
    const pin=d.moved?targetAt(e).pin:d.pin;
    if(pin) connect(pin);
    else if(e.pointerType==="touch") $("#pending").removeAttribute("d");
  }
  if(d.action==="box") {
    hideBox();
    if(d.box) {
      const {x,y,width,height}=d.box;
      const hits=currentSheet().parts.filter(p=>p.x>=x && p.x<=x+width && p.y>=y && p.y<=y+height);
      select([...new Set([...(d.extend?ids():[]),...hits.map(p=>p.id)])]);paint();
    } else if(d.hit) toggle(d.hit);
    else {select([]);paint();}
  }
  if(d.action==="part") {
    if(d.moved) {
      if(spacing?.ids===d.ids.join()) {spacing.dx+=d.dx;spacing.dy+=d.dy;}
      commit(d.before,false);
    } else activate(d.hit,d.selectOnly);
  }
  if(d.action==="pan" && !d.moved) {
    if(d.overview) {camera={...world(e),k:1};autoFit=false;view();}
    else {select([]);start=null;paint();}
  }
});
window.addEventListener("pointercancel",e=>{
  if(touches.has(e.pointerId) || e.pointerId===pointer?.id) cancelPointer();
});
board.addEventListener("wheel",e=>{
  e.preventDefault();
  zoom(camera.k*Math.exp(-e.deltaY*.0015),e);
},{passive:false});
window.addEventListener("keydown",e=>{
  if(e.defaultPrevented || e.isComposing || dialog.open) return;
  if(e.key==="Escape") {
    contacts.releaseAll();
    if(e.target.matches("#property input")) {e.target.value=selection()[e.target.id];paint();}
    if(e.target.id==="caption") e.target.value=selection().caption??"";
    if(e.target===$("#search")) {e.target.value="";$("#catalog").innerHTML=library("");refreshShelf();}
    menu(false);main.dataset.panel="";mode="select";cancelPointer();board.focus();return;
  }
  const k=e.key.toLowerCase();
  if((e.ctrlKey||e.metaKey) && k==="f" && !pointer && !touches.size) {
    e.preventDefault();command("locate");return;
  }
  if(e.target.matches("input,textarea,select")) {
    if((e.ctrlKey||e.metaKey) && (k==="s"||k==="o")) {
      e.preventDefault();
      if(e.target.matches("#property input,#caption")) {
        e.target.blur();
        if(e.target.getAttribute("aria-invalid")==="true") return;
      }
      command(k==="s"?"save":"open");
    }
    return;
  }
  if(pointer || touches.size) return;
  if(document.body.dataset.view==="work" && !((e.ctrlKey||e.metaKey) && ["s","o","z","y"].includes(k))) return;
  if(e.ctrlKey||e.metaKey) {
    const c={a:"all",c:"copy",x:"cut",v:"paste",z:e.shiftKey?"redo":"undo",y:"redo",s:"save",o:"open"}[k];
    if(c){e.preventDefault();command(c);}
    return;
  }
  if(e.key==="Enter") {
    const {pin,part,wire}=e.target.dataset;
    if(pin) connect(pin);
    else if(part||wire) activate(part||wire);
    else return;
    e.preventDefault();
    board.querySelector(`[data-${pin?"pin":part?"part":"wire"}="${pin||part||wire}"]`)?.focus();
    return;
  }
  if(e.code==="Space" && !e.target.matches("button,summary")) {
    e.preventDefault(); if(!e.repeat) space=true;return;
  }
  if(k==="/") {
    e.preventDefault();
    findPart();
    return;
  }
  if(e.altKey && k==="arrowleft") {e.preventDefault();goBack();return;}
  if(k.startsWith("arrow") && selection()?.type) {
    e.preventDefault();const n=e.shiftKey?160:16;
    const list=ids(),dx=k==="arrowleft"?-n:k==="arrowright"?n:0,dy=k==="arrowup"?-n:k==="arrowdown"?n:0;
    if(spacing?.ids===list.join()) {spacing.dx+=dx;spacing.dy+=dy;}
    change(()=>moveParts(doc,list,dx,dy),false);
    return;
  }
  const cmd=keys.match(k) || ({delete:"delete",backspace:"delete","?":"commands"})[k];
  if(cmd) {e.preventDefault();command(cmd);}
});
window.addEventListener("keyup",e=>{
  if(e.code==="Space" && space){if(space===true) command("run");space=false;}
});
window.addEventListener("blur",()=>{space=false;if(pointer || touches.size) cancelPointer();});
function layoutChanged() {
  if(pointer || touches.size) cancelPointer();
  const focus=document.activeElement;
  if(mobile.matches && $("#library").contains(focus)) main.dataset.panel="library";
  else if(mobile.matches && !bottomInspector.matches && $("#properties").contains(focus)) main.dataset.panel="properties";
  else main.dataset.panel="";
}
mobile.addEventListener("change",layoutChanged);
bottomInspector.addEventListener("change",layoutChanged);
new ResizeObserver(()=>autoFit?fit():view()).observe(board);
document.body.inert=true;
await restoreLocal();
document.body.inert=false;
simulate();paint();autoFit?fit():view();
