import {instances} from "../simulation/repeat.js";

// A bank has one shared input. Only private, unloaded outputs can be
// represented by a single solution for all unmodified instances.
export const bankChips=["not","buf"].map(type=>({
  id:type,ports:["a","z","v","g"],
  parts:[{id:"U",type,inputs:["a"],out:"z",vcc:"v",gnd:"g"}],
}));

export function bankSettings({count,model,overrides}) {
  const valid=name=>bankChips.some(chip=>chip.id===name);
  if(!valid(model) || !Array.isArray(overrides)) throw Error("Invalid bank");
  const edits=overrides.map(({index,model})=>{
    if(!valid(model)) throw Error("Invalid model");
    return {index,model};
  });
  instances({count,model,overrides:edits});
  return {count,model,overrides:edits};
}

// The editor numbers rows from 1. Files and the solver address them from 0.
export function rowIndex(position,count) {
  if(typeof position!=="string" || !/^[1-9]\d*$/.test(position) || BigInt(position)>BigInt(count)) {
    throw Error("Invalid position");
  }
  return String(BigInt(position)-1n);
}

export const bankPath=(part,position)=>part.id+"/"+rowIndex(position,part.count)+"/U";

export function bankFields(bank,position) {
  const index=rowIndex(position,bank.count);
  const override=bank.overrides.find(edit=>edit.index===index);
  const choices=selected=>bankChips.map(({id})=>
    `<option value="${id}" ${selected===id?"selected":""}>${id==="not"?"NOT":"버퍼"}</option>`).join("");
  return `<div id="bank">
    <label for="bank-count">반복 개수</label>
    <form id="resize-bank"><input class="lab-field" inputmode="numeric" id="bank-count" value="${bank.count}" required>
      <button>적용</button></form>
    <label for="bank-default">공통 동작</label>
    <select id="bank-default">${choices(bank.model)}</select>
    <label for="bank-position">측정할 위치 · 1부터 시작</label>
    <form id="goto-bank"><input class="lab-field" inputmode="numeric" id="bank-position" value="${position}" required>
      <button>이동</button></form>
    <div class="presets">
      <button data-position="1">처음</button>
      <button data-position="${BigInt(bank.count)>1n?BigInt(bank.count)-1n:1}">끝에서 둘째</button>
      <button data-position="${bank.count}">마지막</button>
    </div>
    <label for="bank-override">이 위치의 동작 · 개별 변경 ${bank.overrides.length}개</label>
    <select id="bank-override"><option value="">공통 동작 사용</option>${choices(override?.model)}</select>
    <div role="alert" id="bank-error"></div>
  </div>`;
}
