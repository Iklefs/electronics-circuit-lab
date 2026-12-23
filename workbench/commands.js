import {esc} from "./draw.js";

const key="circuit-lab:keys:1";
const defaults={
  select:["선택","v"],multi:["다중 선택","m"],wire:["배선","w"],hand:["화면 이동","h"],
  duplicate:["복제","d"],rotate:["회전","r"],package:["칩으로 묶기","g"],
  "enter-chip":["내부 보기","i"],unpack:["칩 풀기","u"],fit:["전체 보기","f"],
};
const fixed={
  undo:["실행 취소","Ctrl Z"],redo:["다시 실행","Ctrl Shift Z"],
  copy:["복사","Ctrl C"],cut:["잘라내기","Ctrl X"],paste:["붙여넣기","Ctrl V"],
  all:["전체 선택","Ctrl A"],locate:["회로에서 찾기","Ctrl F"],
  delete:["삭제","Delete"],save:["파일로 저장","Ctrl S"],open:["회로 열기","Ctrl O"],
  cpu:["한 칸 더 · 4비트 CPU",""],divider:["전압 분배 회로",""],button:["A 버튼 입력부",""],
  bell:["초인종 수리",""],export:["실험 기록 · 내보내기",""],
  preferences:["개인 화면 설정",""],light:["빛과 소리 실험",""],face:["외장 구성",""],back:["이전 화면","Alt ←"],"keep-chip":["내 칩에 저장",""],
  help:["사용법",""],"find-part":["부품함 검색","/"],
};
const letters=()=>Object.fromEntries(Object.entries(defaults).map(([cmd,[,letter]])=>[cmd,letter]));
const platform=s=>navigator.platform.includes("Mac")?s.replace("Ctrl","⌘"):s;
export function commandKeys(modal,run,notice) {
  let keys=letters(),enabled=true;
  try {
    const record=JSON.parse(localStorage.getItem(key));
    const values=Object.keys(keys).map(cmd=>record?.keys?.[cmd]);
    if(values.every(v=>typeof v==="string"&&/^[a-z]$/.test(v)) && new Set(values).size===values.length) {
      keys=Object.fromEntries(Object.keys(keys).map((cmd,i)=>[cmd,values[i]]));
      enabled=record.enabled!==false;
    }
  } catch { /* storage is optional */ }
  const label=cmd=>Object.hasOwn(keys,cmd)?enabled?keys[cmd].toUpperCase():"":platform(fixed[cmd]?.[1]??"");
  function refresh() {
    for(const button of document.querySelectorAll("#tools [data-cmd],#zoom [data-cmd=fit]")) {
      const cmd=button.dataset.cmd;
      const name=(defaults[cmd]??fixed[cmd])[0];
      button.title=name+(label(cmd)?" ("+label(cmd)+")":"");
      button.setAttribute("aria-label",button.title);
    }
  }
  function persist() {
    try {localStorage.setItem(key,JSON.stringify({keys,enabled}));}
    catch {notice("단축키 변경은 이 탭에서만 유지됩니다.");}
    refresh();
  }
  function open() {
    modal("명령 찾기",`<input class="lab-field" id="command-query" type="search" aria-label="명령 이름" placeholder="명령 이름 검색">
      <div id="command-list"></div><p id="key-error" role="alert"></p>
      <label><input type="checkbox" id="use-keys" ${enabled?"checked":""}> 한 글자 단축키 사용</label>
      <button type="button" id="keys-reset">기본값 복원</button>`);
    const list=document.querySelector("#command-list"),query=document.querySelector("#command-query");
    function filter() {
      list.innerHTML=Object.entries({...defaults,...fixed}).filter(([,entry])=>entry[0].includes(query.value.trim())).map(([cmd,[name]])=>
        `<div><button type="button" data-run="${cmd}">${name}<kbd>${esc(label(cmd))}</kbd></button>`+
        (keys[cmd]?`<input aria-label="${name} 단축키" data-key="${cmd}" maxlength="1" value="${keys[cmd].toUpperCase()}">`:"")+"</div>").join("");
    }
    list.onclick=e=>{
      const cmd=e.target.closest("[data-run]")?.dataset.run;
      if(cmd) {document.querySelector("#dialog").close();requestAnimationFrame(()=>run(cmd));}
      if(e.target.dataset.key) e.target.select();
    };
    list.oninput=e=>{
      const cmd=e.target.dataset.key,letter=e.target.value.toLowerCase();
      if(!letter) return;
      const conflict=Object.keys(keys).find(id=>id!==cmd && keys[id]===letter);
      const error=document.querySelector("#key-error");
      error.textContent=conflict?"작업대의 ‘"+defaults[conflict][0]+"’ 명령과 겹칩니다.":/^[a-z]$/.test(letter)?"":"영문 한 글자를 입력하세요.";
      if(!error.textContent) {keys[cmd]=letter;persist();}
      filter();
    };
    query.oninput=filter;
    query.onkeydown=e=>{if(e.key==="Enter" && !e.isComposing){e.preventDefault();list.querySelector("button")?.click();}};
    const toggle=document.querySelector("#use-keys");
    toggle.onchange=()=>{enabled=toggle.checked;persist();filter();};
    document.querySelector("#keys-reset").onclick=()=>{
      keys=letters();enabled=toggle.checked=true;persist();filter();document.querySelector("#key-error").textContent="";
    };
    filter();query.focus();
  }
  refresh();
  return {open,label,match:k=>enabled && Object.keys(keys).find(cmd=>keys[cmd]===k)};
}
