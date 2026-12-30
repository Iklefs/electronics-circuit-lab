import {catalog,checkedValue,restore,pins,route} from "./circuit.js";
import {esc,pathOf} from "./draw.js";
import {icon} from "./art.js";
import {faceTypes,roles,preview,project,extract} from "./modules.js";

const $=selector=>document.querySelector(selector);
export const titleOf=p=>(p.name??catalog[p.type]?.name??"배선")+(p.caption?" · "+p.caption:"");
const nameOf=p=>esc(p.id+" · "+titleOf(p));
const primary=label=>`<button value="ok" class="lab-button" data-kind="primary">${label}</button>`;

// Each touched field is validated before committing one undoable edit.
export function bulkFields(parts) {
  const def=catalog[parts[0].type];
  let controls="";
  if(def?.unit && parts.every(p=>p.type===parts[0].type)) {
    const labels={value:def.field,initial:"초기 전압",high:"높은 전압",low:"낮은 전압"};
    for(const key of ["value",...Object.keys(def.voltages??{})]) {
      const value=parts.every(p=>p[key]===parts[0][key])?parts[0][key]:"";
      controls+=`<label>${labels[key]} · ${key==="value"?def.unit:"V"}
        <input class="lab-field" name="${key}" value="${esc(value)}" placeholder="여러 값"></label>`;
    }
  } else if(parts.every(p=>p.type===parts[0].type && p.bit!==undefined)) {
    controls='<label>입력 상태<select name="bit"><option value="">기존 상태 유지</option><option value="1">1 · 닫힘</option><option value="0">0 · 열림</option></select></label>';
  }
  return `<div class="identity"><div>${icon("multi")}</div><b>부품 ${parts.length}개 선택</b></div>
    <p class="members">${parts.slice(0,10).map(p=>p.id).join(" · ")}${parts.length>10?" …":""}</p>
    ${controls?`<form id="bulk">${controls}<div id="error" role="alert"></div>${primary("일괄 적용")}</form>`:""}
    <p class="explain">파란 배선은 함께 복제됩니다. 주황색 테두리의 단자는 바깥 회로에 연결된 곳입니다.</p>`;
}
export function bulkPatch(form,parts) {
  const patch={};
  for(const [key,raw] of new FormData(form)) {
    const field=form.elements.namedItem(key);
    if(raw.trim()==="" || raw===field.defaultValue) continue;
    patch[key]=key==="bit"?raw==="1":checkedValue(raw,key==="value"?catalog[parts[0].type].unit:"V");
  }
  return patch;
}

export function packageDialog(modal,doc,items,apply) {
  const outside=[...faceTypes,"ground","dc","pulse"];
  const io=items.filter(p=>catalog[p.type]?.pinRole);
  const parts=items.filter(p=>!catalog[p.type]?.pinRole);
  const defaultInside=parts.some(p=>!outside.includes(p.type));
  modal("칩으로 묶기",`<label>칩 이름<input class="lab-field" id="chip-name" value="새 칩" required></label>
    ${parts.length?"<p>칩에 넣을 부품을 선택하세요. 체크를 해제하면 바깥 회로에 남습니다.</p>":""}
    <div id="chip-members" class="choices">${parts.map(p=>`<label><input type="checkbox" value="${p.id}" ${!defaultInside||!outside.includes(p.type)?"checked":""}>${nameOf(p)}</label>`).join("")}</div>
    ${io.length?`<h3>논리 입출력</h3>
      <p>핀으로 쓰면 부품은 바깥에 남고 연결된 핀에 이름이 붙습니다.</p>
      <div id="chip-io">${io.map(p=>`<label>${nameOf(p)}
        <select data-io="${p.id}">
          <option value="pin">${catalog[p.type].pinRole} 핀</option>
          <option value="inside" ${parts.length?"":"selected"}>칩 내부</option>
          <option value="outside">외부 부품</option>
        </select></label>`).join("")}</div>
      <p id="io-note" role="status"></p>`:""}
    <div id="package-summary"></div><div id="port-list"></div>
    <div id="package-error" role="alert"></div>${primary("칩으로 묶기")}`,()=>apply(result));
  let result,ids,ports;
  const list=$("#port-list");
  const choices=Array.from(document.querySelectorAll("#chip-io select"));
  // Regenerate suggestions as membership changes, retaining manual edits
  // only for the same physical terminal.
  const edits=new Map();
  list.oninput=e=>{
    const row=e.target.closest(".port-row");
    const {pin}=ports[row.dataset.index];
    const key=e.target.type==="checkbox"?"checked":e.target.matches("select")?"role":"name";
    if(!edits.has(pin)) edits.set(pin,{});
    edits.get(pin)[key]=key==="checked"?e.target.checked:e.target.value;
  };
  function refresh() {
    ids=Array.from($("#chip-members").querySelectorAll(":checked"),el=>el.value);
    const markers=[];
    choices.forEach((field,i)=>{
      if(field.value==="inside") ids.push(io[i].id);
      if(field.value==="pin") markers.push(io[i]);
    });
    const suggestion=preview(doc,ids,markers);
    ports=suggestion.ports.map(port=>({...port,...edits.get(port.pin)}));
    if(io.length) {
      const mapped=new Set(ports.flatMap(port=>port.sources??[]));
      const missing=markers.filter(p=>!mapped.has(p.id)).map(p=>p.id);
      $("#io-note").textContent=missing.length?`다음 부품은 칩 내부와 연결되지 않아 핀이 생기지 않습니다. ${missing.join(", ")}`:
        ports.some(p=>p.sources?.length>1)?"같은 배선에 연결된 입출력은 핀 하나를 공유합니다. 아래에서 이름을 확인하세요.":"";
    }
    const inside=new Set(ids);
    const rest=project(doc).parts.filter(p=>!inside.has(p.id));
    $("#package-summary").textContent=`${suggestion.kind} · 내부 ${ids.length}개 · 외부 ${rest.length}개 ${rest.slice(0,8).map(p=>p.id).join(" ")}`;
    list.innerHTML=ports.map((port,i)=>`<div class="port-row" data-index="${i}">
      <label><input type="checkbox" ${port.required?"disabled checked":port.checked===false?"":"checked"}>${port.sources?esc(port.sources.join(", "))+" → ":""}${esc(port.pin)}</label>
      <input class="lab-field" aria-label="${port.pin} 핀 이름" value="${esc(port.name)}">
      <select aria-label="${port.pin} 역할">${roles.map(role=>`<option ${role===port.role?"selected":""}>${role}</option>`).join("")}</select>
      <button type="button" title="한 칸 위로">↑</button></div>`).join("");
    $("#package-error").textContent="";
  }
  list.onclick=e=>{
    const row=e.target.closest(".port-row");
    if(row && e.target.closest("button") && row.previousElementSibling) list.insertBefore(row,row.previousElementSibling);
  };
  $("#chip-members").onchange=refresh;
  if(io.length) $("#chip-io").onchange=refresh;
  refresh();
  $("#content [value=ok]").onclick=e=>{
    const ordered=Array.from(list.children).filter(row=>row.querySelector("input").checked).map(row=>({
      ...ports[row.dataset.index],name:row.querySelector(".lab-field").value.trim(),role:row.querySelector("select").value,
    }));
    const name=$("#chip-name").value.trim();
    if(!name || !ids.length || ordered.some(p=>!p.name) || new Set(ordered.map(p=>p.name)).size!==ordered.length) {
      e.preventDefault();
      $("#package-error").textContent="부품을 선택하고 칩 이름과 서로 다른 핀 이름을 입력하세요.";
    } else result={ids,name,ports:ordered};
  };
  $("#chip-name").select();
}

export function faceDialog(modal,doc,apply) {
  const parts=doc.parts.filter(p=>faceTypes.includes(p.type));
  modal("외장 구성",`<p>작업대 위에 표시할 입력과 출력을 고르세요. 내부 부품도 직접 조작할 수 있습니다.</p>
    <div id="face-list" class="choices">${parts.map(p=>`<label><input type="checkbox" value="${p.id}" ${doc.face?.includes(p.id)?"checked":""}>${nameOf(p)}</label>`).join("")||"조작 부품이나 표시 장치를 먼저 추가하세요."}</div>
    ${primary("외장 적용")}`,()=>apply(Array.from($("#face-list").querySelectorAll(":checked"),el=>el.value)));
}

// Chip templates are independent snapshots. Never put the surrounding
// circuit or a waveform in the persistent parts shelf.
const shelfKey="circuit-lab:chips:1";
function templates() {
  const saved=JSON.parse(localStorage.getItem(shelfKey)??"[]");
  return saved.map(data=>{
    const doc=restore(data);
    const visible=project(doc).parts;
    if(visible.length!==1 || visible[0].type!=="chip") throw Error("Invalid saved chip");
    return doc;
  });
}
export function keepChip(doc,id) {
  const library=templates();
  const chip=extract(doc,[id]);
  chip.name=chip.groups.at(-1).name;
  library.push(chip);
  localStorage.setItem(shelfKey,JSON.stringify(library));
}
export function showShelf(search,place) {
  const shelf=$("#my-chips");
  shelf.replaceChildren();
  let library;
  try {library=templates();} catch {return;}
  for(const chip of library) {
    if(!chip.name.toLowerCase().includes(search.trim().toLowerCase())) continue;
    if(!shelf.childElementCount) shelf.innerHTML="<h3>내 칩</h3>";
    const button=document.createElement("button");
    button.innerHTML=icon("chip",18)+esc(chip.name);
    button.onclick=()=>place(chip);
    shelf.append(button);
  }
}

function miniMap({parts,wires}) {
  const endpoints=new Map(parts.flatMap(pins).map(pin=>[pin.key,pin]));
  const lines=wires.map(w=>pathOf(route(endpoints.get(w.a),endpoints.get(w.b)))).join("");
  const bodies=parts.map(p=>`M${p.x-52} ${p.y-26}h104v52h-104Z`).join("");
  return `<path d="${lines}" stroke="currentColor" stroke-width="6" fill="none"/><path d="${bodies}" fill="currentColor"/>`;
}
export function openPlacement(modal,sheet,bundle,dx,dy,place) {
  const source=project(bundle),items=source.parts;
  const original=miniMap(sheet),incoming=miniMap(source);
  modal("붙여넣을 위치",`<p>부품 ${items.length}개와 내부 배선 ${bundle.wires.length}개를 함께 놓습니다. 외부에는 자동으로 연결되지 않습니다.</p>
    <div class="offsets"><label>가로 이동 · px<input class="lab-field" type="number" step="16" id="offset-x" value="${dx}" required></label>
    <label>세로 이동 · px<input class="lab-field" type="number" step="16" id="offset-y" value="${dy}" required></label></div>
    <svg id="map-preview" role="img" aria-label="기존 부품은 회색, 새 부품은 파란색">
      <g color="#93a4b8">${original}</g><g color="#2252cf" id="incoming">${incoming}</g></svg>
    <div id="placement-preview"></div>${primary("배치")}`,()=>place(Number($("#offset-x").value),Number($("#offset-y").value)));
  function show() {
    const x=Number($("#offset-x").value),y=Number($("#offset-y").value);
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    function include(px,py) {
      left=Math.min(left,px-100);right=Math.max(right,px+100);
      top=Math.min(top,py-80);bottom=Math.max(bottom,py+80);
    }
    for(const p of sheet.parts) include(p.x,p.y);
    for(const p of items) include(p.x+x,p.y+y);
    $("#map-preview").setAttribute("viewBox",[left,top,right-left,bottom-top].join(" "));
    $("#incoming").setAttribute("transform",`translate(${x} ${y})`);
    $("#placement-preview").textContent="새 부품 · "+items.slice(0,6).map(p=>p.id+" → ("+(p.x+x)+", "+(p.y+y)+")").join(" · ");
    $("#content [value=ok]").disabled=!bundle.parts.every(p=>Number.isSafeInteger(p.x+x)&&Number.isSafeInteger(p.y+y));
  }
  $("#offset-x").oninput=$("#offset-y").oninput=show;show();
}
