import {valueLabel,word} from "./sequential.js";
import {partAt} from "../simulation/repeat.js";
import {bankFields,bankPath} from "./bank.js";
import {catalog,resistance} from "./catalog.js";
import {adjuster,contact} from "./controls.js";
import {icon,glyph} from "./art.js";
import {esc,format,potential,levelOf,brightness,toneLabel} from "./draw.js";

const definitions = {
  clock:"0 V에서 시작하는 5 V 클록입니다. 주기를 바꾸면 새 기록을 시작합니다.",
  dff:"CLK가 0에서 1로 바뀔 때 EN이 1이면 D를 Q에 저장합니다. EN을 5 V에 연결하면 항상 기록합니다.",
  register:"CLK 상승 시 EN이 1이면 D3…D0을 Q3…Q0에 저장합니다. 맨 위가 최상위 비트입니다.",
  rom:"A3…A0의 주소로 선택한 값을 Q3…Q0에 출력합니다. 주소별 값을 바꾸면 회로가 초기화됩니다.",
  button:"누르는 동안에만 두 단자가 연결됩니다. 손을 떼면 즉시 열리는 이상적인 접점입니다.",
  dial:"두 단자 사이의 저항을 150 Ω에서 1,150 Ω까지 바꿉니다. 처음에는 0%입니다. 실제 손잡이의 접촉 저항은 생략합니다.",
  light:"가상 광원이 밝을수록 저항이 작아집니다. 0%에서 10,180 Ω, 처음 밝기인 100%에서 180 Ω입니다. 실제 센서의 지연과 비선형성은 생략합니다.",
  meter:"한 단자의 전압을 접지 기준으로 읽습니다. 전류를 소비하지 않는 이상적인 전압계입니다.",
  buzzer:"접지 기준 3.5 V 이상에서 440 Hz 신호가 켜집니다. 1.5 V 이하에서 꺼지고 X에서는 무음입니다. 전류를 소비하지 않습니다. 소리 켜기를 누르세요.",
  dc:"두 단자 사이에 일정한 전압을 만듭니다.",
  capacitor:"첫 단자(+)와 둘째 단자 사이의 초기 전압에서 충전이나 방전을 시작합니다.",
  pulse:"높은 전압에서 시작해 반 주기마다 두 전압을 번갈아 출력합니다. 듀티비는 50%입니다.",
  resistor:"저항값을 높이면 같은 전압에서 흐르는 전류가 줄어듭니다.",
  switch:"회로도에서 스위치를 눌러 전류가 흐르는 길을 열거나 닫으세요.",
  led:"삼각형 끝의 막대가 음극입니다. 정격 전류는 20 mA입니다.",
  ground:"모든 접지는 같은 0 V 기준점으로 연결됩니다.",
  junction:"한 접점에 여러 배선을 연결해 회로를 분기할 수 있습니다.",
  repeat:"입력 하나를 공유합니다. 선택한 위치의 출력을 아래에서 측정하세요.",
  input:"부품 이름을 누르면 선택하고, 숫자를 누르면 0 V와 5 V 사이에서 전환합니다.",
  probe:"접지 기준으로 1.5 V 이하는 0, 3.5 V 이상은 1입니다. X는 판정할 수 없는 상태입니다.",
  and:"두 입력이 모두 1이면 1을 출력합니다.", or:"두 입력 중 하나라도 1이면 1을 출력합니다.",
  xor:"두 입력이 서로 다르면 1을 출력합니다.",not:"0을 입력하면 1, 1을 입력하면 0을 출력합니다.",
};

export const tools = [
  ["select","선택 (V)","선택"],["multi","다중 선택 (M)","다중"],["wire","배선 (W)","배선"],["hand","화면 이동 (H)","이동"],null,
  ["undo","실행 취소 (Ctrl+Z)","취소"],["redo","다시 실행 (Ctrl+Shift+Z)","다시"],null,
  ["rotate","회전 (R)","회전"],["duplicate","복제 (D)","복제"],["delete","삭제 (Delete)","삭제"],
];
export const toolButtons = tools.map(t=>t?
  `<button class="icon" title="${t[1]}" data-cmd="${t[0]}">${icon(t[0])}<span>${t[2]}</span></button>`:'<span class="divider"></span>').join("");

export function library(filter) {
  const controls=["button","dial","light","meter","buzzer"];
  const types=Object.keys(catalog).filter(t=>!controls.includes(t));
  const query=filter.trim().toLowerCase();
  return [["기본 부품",types.slice(0,8)],["조작과 표시",controls],["논리 부품",types.slice(8)]].map(([name,list])=>{
    const items=list.filter(t=>[catalog[t].name,t,catalog[t].ref,catalog[t].search??""].some(s=>s.toLowerCase().includes(query)));
    return items.length?`<details open><summary>${name}${icon("down",16)}</summary><div class="tiles">
    ${items.map(t=>`<button data-add="${t}" title="${catalog[t].name} 추가">${glyph(t)}<span>${catalog[t].name}</span></button>`).join("")}
    </div></details>`:"";
  }).join("") || '<p class="empty">일치하는 부품이 없습니다.</p>';
}

const words=(n,v,legend)=>Array.from({length:n},(_,i)=>`<option value="${i}" ${v===i?"selected":""}>${n===2?i:i+" · "+word(i)}${legend?.[i]?" "+esc(legend[i]):""}</option>`).join("");
function storageFields(item,def) {
  const pins=def.leads.map((name,i)=>`<option value="${i}" ${i===def.output?"selected":""}>${name}</option>`).join("");
  const settings=item.type==="rom"?`<details id="rom-table"><summary>ROM 내용 편집</summary>
    ${item.words.map((v,i)=>`<label>주소 ${i}<select data-word="${i}">${words(16,v,item.legend)}</select></label>`).join("")}</details>`:
    `<label>초기값<select id="seed">${words(item.type==="dff"?2:16,item.seed)}</select></label>`;
  return `<div class="storage-fields">${settings}<label>파형 단자<select id="device-pin">${pins}</select></label></div>`;
}

export function fields(item,position,related=[],explain=false) {
  if (!item) return `<div class="empty">${icon("select",30)}<b>부품을 선택하세요</b>부품의 속성과 측정값을<br>여기에서 확인할 수 있습니다.</div>`;
  if(item.type==="chip") return `<div class="identity"><div>${icon("chip")}</div><b>${esc(item.name)}</b><span>${item.id}</span></div>
    <div class="edit-actions"><button data-cmd="enter-chip">내부 보기</button><button data-cmd="unpack">칩 풀기</button>
    <button data-cmd="keep-chip">내 칩에 저장</button></div>
    ${item.ports.length?`<label class="signal-select">파형 측정 핀<select id="chip-signal">${item.ports.map((port,i)=>`<option value="${i}">${esc(port.name)} · ${esc(port.pin)}</option>`).join("")}</select></label>`:""}`;
  const {type,id,value,bit}=item;
  const def=catalog[type];
  const info=def?definitions[type]:"배선을 선택하고 Delete를 누르면 연결이 해제됩니다.";
  let field="";
  if(def?.leads) field=storageFields(item,def);
  else if(["and","or","xor"].includes(type)) field=`<label class="storage-fields">게이트 종류<select id="gate-model">
    ${["and","or","xor"].map(t=>`<option value="${t}" ${type===t?"selected":""}>${catalog[t].name}</option>`).join("")}</select></label>`;
  else if(type==="repeat") field=bankFields(item,position);
  else if(type==="button") field=contact(id);
  else if(item.setting!==undefined) field=adjuster(item)+`<p>저항 ${resistance(item)} Ω</p>`;
  else if (def?.unit) {
    field=`<form id="property"><label for="value">${def.field}</label>
      <div class="lab-field"><input id="value" autocomplete="off" spellcheck="false" aria-describedby="error" value="${esc(value)}"><span>${def.unit}</span></div>
      ${Object.keys(def.voltages??{}).map(key=>`<label for="${key}">${{initial:"초기 전압",high:"높은 전압",low:"낮은 전압"}[key]}</label>
        <div class="lab-field"><input id="${key}" autocomplete="off" spellcheck="false" aria-describedby="error" value="${esc(item[key])}"><span>V</span></div>`).join("")}
      <div id="error" role="alert"></div>
      ${type==="resistor"?`<div class="presets">${["100","330","1 k"].map(n=>`<button type="button" data-preset="${n}" class="${value===n?"chosen":""}">${n.endsWith("k")?n:n+" "}Ω</button>`).join("")}</div>`:""}
    </form>`;
  } else if (bit!==undefined) {
    const choices=type==="switch"?["열림","닫힘"]:["0 · 0 V","1 · 5 V"];
    field=`<label>${type==="switch"?"스위치 상태":"입력값"}</label><div class="presets">${choices.map((v,i)=>`<button data-bit="${i}" class="${bit===!!i?"chosen":""}">${v}</button>`).join("")}</div>`;
  } else if (!def) field=`<div class="endpoints">${item.a.split(":")[0]} ↔ ${item.b.split(":")[0]}</div>`;
  if(type==="led") field+=`<details id="why" ${explain?"open":""}>
    <summary>왜 이 밝기일까?</summary>
    <p>LED 전류를 정격 20 mA와 비교해 밝기를 표시합니다. 전류가 절반이면 50%입니다. 실제 눈에 보이는 밝기와는 차이가 있습니다.</p>
    <p>직렬 저항을 높이면 전류가 줄어듭니다. 기본 예제에서 330 Ω을 1 kΩ으로 바꾼 뒤 실행 취소로 복원해 보세요.</p>
    ${related.map(p=>`<button data-related="${p.id}">${p.id} · ${catalog[p.type].name} 보기</button>`).join("")}
    </details>`;
  return `<div class="identity"><div>${def?glyph(type):icon("wire")}</div>
    <b>${esc(def?.name??"배선")}</b><span>${id}</span></div>
    ${field}
    ${def?.pinRole?
      `<label class="io-caption">핀 이름<input id="caption" class="lab-field" maxlength="16" placeholder="${type==="input"?"A, CLK 등":"합계, OUT 등"}" value="${esc(item.caption??"")}"></label>
      <p class="io-help">회로와 함께 선택해 칩으로 묶으면 이 이름을 씁니다.</p>`:
      def?.leads || ["button","led","and","or","xor"].includes(type)?
      `<label>표시 이름<input id="caption" class="lab-field" maxlength="16" placeholder="${id}" value="${esc(item.caption??"")}"></label>`:""}
    <p class="explain">${info}</p>`;
}

export function metrics(item,frame,nets,running,problem,mode="실시간",position) {
  if(!item) return "";
  const {id,type}=item, m=frame && type==="repeat"?partAt(frame,bankPath(item,position)):frame?.parts[id];
  const unipolar = !type || ["ground","junction","probe","buzzer","meter"].includes(type);
  const v=potential(frame,nets,item.a||id+":0");
  const rows = [];
  if(catalog[type]?.leads) {
    rows.push(["출력",esc(valueLabel(m?.value,item.legend))]);
    if(type==="rom") rows.push(["주소",m?.address??"—"]);
    else rows.push(["클록 상승",m?.edges??"—"]);
    catalog[type].leads.forEach((pin,i)=>rows.push([pin,format(potential(frame,nets,id+":"+i),"V")]));
  } else if(type==="chip") {
    for(const port of item.ports) {
      const volts=potential(frame,nets,port.pin);
      const logic=frame?levelOf(volts):"—";
      rows.push([esc(port.name)+" · "+port.role,format(volts,"V")+" / "+logic]);
    }
  } else if(type==="repeat") {
    rows.push(["위치",position],["출력 전압",format(m?.volts,"V")],["논리 출력",m?.drive??"—"]);
  } else if (unipolar) {
    rows.push(["전압",format(v,"V")]);
    if(type==="buzzer") rows.push(["부저 신호",frame?toneLabel(levelOf(v)):"—"]);
    if(type==="probe") rows.push(["논리값",frame?levelOf(v):"—"]);
  } else {
    rows.push([["not","and","xor","or"].includes(type)?"출력 전압":"전압", format(m?.volts,"V")],["전류",format(m?.amps,"A")]);
    if (["not","and","xor","or"].includes(type)) {
      rows.push(["입력",m?.inputs.map(i=>i.level).join(" · ")??"—"],["논리 출력",m?.drive??"—"]);
    } else rows.push(["전력",format(m?.watts,"W")]);
  }
  if(type==="led") rows.push(["상대 밝기",brightness(m)]);
  if(m?.inputs?.some(i=>i.level==="X")) rows.push(["X 판정","입력 전압이 미정이거나 1.5~3.5 V 사이입니다."]);
  const warn = problem || (m?.overRating?"LED 정격 전류 20 mA를 초과했습니다. 저항값을 높여 보세요.":"");
  return `<div class="measure-head">${icon("pulse",19)}<h3>측정값</h3>${frame?`<small><em></em>${mode}</small>`:""}</div>
    <dl>${rows.map(([l,x])=>`<div><dt>${l}</dt><dd>${x}</dd></div>`).join("")}</dl>
    ${warn?`<div class="warn">${icon("warn",15)}${warn}</div>`:!running&&!frame?'<p class="explain">실행을 누르면 측정값이 표시됩니다.</p>':frame&&rows[0]?.[1]==="—"?'<p class="explain">전압을 측정할 수 없습니다. 연결과 접지를 확인하세요.</p>':""}`;
}

export const shortcuts = key=>`<div class="help">
  <p>부품함에서 원하는 부품을 끌어 놓거나 눌러 추가하세요. 작은 원 두 개를 차례로 누르면 배선이 연결됩니다.</p>
  <p>스위치나 논리 입력을 누르면 상태가 바뀝니다. 빈 곳을 끌어 이동하세요. 두 손가락을 벌리거나 모으면 확대·축소되고, 함께 끌면 화면이 이동합니다. 마우스 휠로도 확대할 수 있습니다.</p>
  ${[["명령 찾기 / 키 변경","?"],["선택 / 다중 / 배선 / 이동",["select","multi","wire","hand"].map(key).join(" · ")],["회전 / 복제 / 삭제",[key("rotate"),key("duplicate"),"Delete"].join(" · ")],["칩 묶기 / 내부 / 풀기",["package","enter-chip","unpack"].map(key).join(" · ")],["복사 / 잘라내기 / 붙여넣기","Ctrl C · X · V"],["부품 이동","방향키"],["실행 취소 / 다시 실행","Ctrl Z · Ctrl Shift Z"],["파일 저장 / 열기","Ctrl S · Ctrl O"],["전체 보기 / 부품함 검색",key("fit")+" · /"],["회로에서 찾기","Ctrl F"],["실행·정지 / 취소","Space · Esc"]].map(([l,k])=>`<div>${l}<kbd>${k}</kbd></div>`).join("")}
  <p>커패시터, 펄스 전원 또는 클록이 있으면 0 ms에서 시작합니다. 한 단계로 정해진 시간만큼 진행하고, 일시정지 후 파형이나 슬라이더에서 전압을 읽으세요. 회로 구성이나 부품값을 바꾸면 새 기록을 시작합니다.</p>
  <p>다중 선택 도구로 부품을 하나씩 누르거나 영역을 드래그하세요. Shift를 누른 채 추가로 선택할 수 있습니다. 부품을 함께 옮길 때는 선택 도구를 쓰세요.</p>
  <p>축소된 전체 보기에서 원하는 지점을 누르면 확대됩니다. 회로 메뉴의 ‘회로에서 찾기’로 번호를 검색해 바로 이동할 수도 있습니다.</p>
  <p>논리 부품에는 5 V 전원이 내장됩니다. 접지가 없으면 첫 직류 전원의 음극을 0 V로 둡니다.</p>
</div>`;
