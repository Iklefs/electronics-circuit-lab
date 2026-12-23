import {valueLabel} from "./sequential.js";
import {catalog,resistance} from "./catalog.js";
import {format,brightness,levelOf,potential,toneLabel} from "./draw.js";

const $=s=>document.querySelector(s);
const preferenceKey="circuit-lab:personal:1";
const modes=["both","work","circuit"];
export function personalView(notice) {
  let start="both",size=22,explain=false,wireSignals=false;
  try {
    const value=JSON.parse(localStorage.getItem(preferenceKey));
    if(modes.includes(value?.start)) start=value.start;
    if(Number.isInteger(value?.size) && value.size>=12 && value.size<=45) size=value.size;
    explain=value?.explain===true;
    wireSignals=value?.wireSignals===true;
  } catch { /* Defaults also work when storage is disabled. */ }
  function save() {
    try {localStorage.setItem(preferenceKey,JSON.stringify({start,size,explain,wireSignals}));}
    catch {notice("개인 설정을 이 창에서만 유지합니다.");}
  }
  let mode=start;
  function apply(hasFace) {
    const current=hasFace?mode:"circuit";
    $("#view-mode").hidden=!hasFace;
    $("#views [data-cmd=face]").hidden=!hasFace;
    $("#view-mode").value=current;
    document.body.dataset.view=current;
    document.body.style.setProperty("--front-size",size+"dvh");
    $("#front").hidden=current==="circuit";
    $("main").inert=current==="work";
  }
  return {
    apply,
    get explain(){return explain;},
    get wireSignals(){return wireSignals;},
    rememberExplanation(open){explain=open;save();},
    reset(){mode=start;},
    show(value,hasFace){mode=value;apply(hasFace);},
    configure(modal,hasFace,refresh) {
      modal("개인 화면 설정",`<div id="preferences">
        <label>작품을 열 때<select id="start-view">${$("#view-mode").innerHTML}</select></label>
        <p>외장이 없으면 회로가 열립니다. 현재 화면을 바꿔도 시작 설정은 유지됩니다.</p>
        <label>함께 보기의 외장 높이 <output>${size}%</output>
          <input type="range" id="front-size" min="12" max="45" value="${size}"></label>
        <label><input type="checkbox" id="show-why" ${explain?"checked":""}> LED 설명 펼쳐 두기</label>
        <section id="wire-options">
          <label><input type="checkbox" id="wire-signals" aria-describedby="wire-levels" ${wireSignals?"checked":""}> 배선 색으로 신호 표시</label>
          <div id="wire-levels">
            <span class="lab-signal" data-signal="1">1 높음</span>
            <span class="lab-signal" data-signal="0">0 낮음</span>
            <span class="lab-signal" data-signal="X">X 미정</span>
            <p>접지 기준으로 3.5 V 이상은 1, 1.5 V 이하는 0입니다. 중간 전압이거나 기준이 없으면 X로 표시합니다.</p>
          </div>
        </section>
        <button class="lab-button" data-kind="primary" value="ok">저장하고 적용</button></div>`,()=>{
        const nextStart=$("#start-view").value;
        if(nextStart!==start) mode=nextStart;
        start=nextStart;
        size=Number($("#front-size").value);
        explain=$("#show-why").checked;
        wireSignals=$("#wire-signals").checked;
        apply(hasFace);
        refresh();
        const why=$("#why");
        if(why) why.open=explain;
        save();
      });
      $("#start-view").value=start;
      $("#front-size").oninput=e=>$("#preferences output").textContent=e.target.value+"%";
    },
  };
}

export function adjuster(part) {
  const {id,type,setting}=part;
  return `<label class="adjuster" data-kind="${type}" style="--setting:${setting}"><span>${id} · ${catalog[type].field}</span>
    <output>${setting}%</output>
    <input type="range" data-adjust="${id}" min="0" max="100" value="${setting}" aria-label="${id} ${catalog[type].field}"></label>`;
}
export function contact(id) {
  return `<button data-hold="${id}" aria-pressed="false">${id} · 누르기</button>`;
}

export function output(part,frame,nets) {
  const {id,type}=part;
  const m=frame?.parts[id];
  if(catalog[type].leads) return valueLabel(m?.value,part.legend);
  if(type==="led") return brightness(m)+" · "+format(m?.amps,"A")+(m?.overRating?" ⚠ 정격 초과":"");
  if(type==="resistor" || part.setting!==undefined)
    return (type==="resistor"?part.value+" Ω":resistance(part)+" Ω")+" · "+format(m?.amps,"A");
  const v=potential(frame,nets,id+":0");
  if(type==="probe") return frame?levelOf(v):"—";
  if(type==="buzzer") return frame?toneLabel(levelOf(v)):"—";
  return format(m?m.volts:v,"V");
}

// Keep input nodes mounted across solver replies so a finger can stay down.
export function updateFace(list,items,frame,nets,atCursor,watch) {
  const front=$("#front");
  const pinned=watch && items.get(watch);
  $("#views").hidden=!list.length && !pinned && $("#sound").hidden;
  $("#watch").hidden=$("#unpin").hidden=!pinned;
  if(pinned) $("#watch").textContent=pinned.id+" · "+output(pinned,frame,nets);
  const key=list.join(",");
  if(front.dataset.parts!==key) {
    front.dataset.parts=key;
    front.innerHTML=list.map(id=>{
      const p=items.get(id);
      if(p.type==="button") return contact(id);
      if(p.setting!==undefined) return adjuster(p);
      return p.bit===undefined?`<button data-find="${id}" data-kind="${p.type}"><span>${catalog[p.type].name}</span><strong></strong></button>`:`<button data-control="${id}"></button>`;
    }).join("");
  }
  list.forEach((id,i)=>{
    const p=atCursor(items.get(id)),el=front.children[i];
    if(p.setting!==undefined) {
      const input=el.querySelector("input");
      if(input.defaultValue!==String(p.setting)) {
        input.defaultValue=input.value=p.setting;
        el.style.setProperty("--setting",p.setting);
        el.querySelector("output").textContent=p.setting+"%";
      }
    } else if(p.bit!==undefined) {
      const label=p.type==="button"?(p.bit?"눌림":"누르기"):p.type==="input"?Number(p.bit):p.bit?"닫힘":"열림";
      el.setAttribute("aria-pressed",p.bit);
      const value=(p.caption??id)+" · "+label;
      if(el.textContent!==value) el.textContent=value;
    } else {
      const m=frame?.parts[id];
      const lit=p.type==="led" && Number(m?.amps)>0;
      el.classList.toggle("lit",lit);
      if(lit) el.style.setProperty("--light",Math.min(1,.18+Number(m.relativeLight)));
      const compact=p.type==="led" && p.caption;
      el.classList.toggle("compact-led",!!compact);
      const value=compact?p.caption+" "+(m?.overRating?"⚠":!m?"—":lit?"●":"○"):
        (p.caption??id)+" · "+output(p,frame,nets);
      el.title=id+" · "+output(p,frame,nets);
      const text=el.querySelector("strong");
      if(text.textContent!==value) text.textContent=value;
    }
  });
}

// Local audio is opt-in and never changes the signal, file or undo stack.
export function soundOutput(notice) {
  const button=$("#sound");
  let context,gain,enabled=false,high=false,away=document.hidden;
  function sync() {
    if(gain) gain.gain.setTargetAtTime(enabled && high && !away?0.04:0,context.currentTime,.006);
    button.textContent=enabled?"소리 끄기":"소리 켜기";
    button.setAttribute("aria-pressed",enabled);
  }
  button.onclick=async()=>{
    try {
      if(!context) {
        context=new AudioContext();
        const wave=context.createOscillator();
        gain=context.createGain();
        gain.gain.value=0;
        wave.frequency.value=440;
        wave.connect(gain).connect(context.destination);
        wave.start();
      }
      if(!enabled) await context.resume();
      enabled=!enabled;
      sync();
    } catch {notice("이 브라우저에서 소리를 켤 수 없습니다.");}
  };
  window.addEventListener("blur",()=>{away=true;sync();});
  window.addEventListener("focus",()=>{away=document.hidden;sync();});
  document.addEventListener("visibilitychange",()=>{away=document.hidden || !document.hasFocus();sync();});
  return (parts,frame,nets)=>{
    button.hidden=!parts.length;
    const next=parts.some(p=>levelOf(potential(frame,nets,p.id+":0"))==="1");
    if(next!==high) {high=next;sync();}
  };
}

// One source per physical pointer or key. Releasing one finger must not
// release a second contact that is still down.
export function momentary(edge) {
  const sources=new Map(),held=new Set();
  function press(source,id) {
    if(sources.has(source)) return;
    if(!held.has(id)) {
      held.add(id);
      if(!edge(id,true)) {held.delete(id);return;}
    }
    sources.set(source,id);
  }
  function release(source) {
    const id=sources.get(source);
    if(!id) return;
    sources.delete(source);
    if(![...sources.values()].includes(id)) {
      held.delete(id);
      edge(id,false);
    }
  }
  const releaseAll=()=>{for(const key of sources.keys()) release(key);};
  document.addEventListener("pointerdown",e=>{
    const b=e.target.closest("button[data-hold]");
    if(!b || e.button!==0) return;
    b.setPointerCapture(e.pointerId);
    press(e.pointerId,b.dataset.hold);
  });
  for(const name of ["pointerup","pointercancel","lostpointercapture"])
    window.addEventListener(name,e=>release(e.pointerId),true);
  window.addEventListener("keydown",e=>{
    const id=e.target.dataset?.hold;
    if(!id || !["Enter","Space"].includes(e.code)) return;
    e.preventDefault();
    if(!e.repeat) press(e.code,id);
  },true);
  window.addEventListener("keyup",e=>release(e.code));
  document.addEventListener("focusout",e=>{
    const id=e.target.dataset?.hold;
    if(!id) return;
    // A redrawn SVG contact may regain focus before the next microtask.
    queueMicrotask(()=>{
      if(document.activeElement?.dataset?.hold!==id)
        for(const key of ["Enter","Space"]) if(sources.get(key)===id) release(key);
    });
  });
  document.addEventListener("focusin",e=>{
    for(const key of ["Enter","Space"]) if(sources.get(key)!==e.target.dataset?.hold) release(key);
  });
  for(const name of ["blur","pagehide","offline"]) window.addEventListener(name,releaseAll);
  document.addEventListener("visibilitychange",()=>{if(document.hidden) releaseAll();});
  return {held,press,release,releaseAll,clear(){sources.clear();held.clear();}};
}
