import {download,capture,materials,table,spice,waveCSV,waveform,readRecord,replayModel,measure} from "./export.js";
import {esc} from "./draw.js";
import {createRunner} from "./runner.js";

const book=[];
const $=id=>document.getElementById("lab-"+id);
const button=(id,label,disabled=false)=>`<button type="button" id="lab-${id}" ${disabled?"disabled":""}>${label}</button>`;
const assembly=`<details><summary>A 버튼 · 브레드보드 조립 안내</summary>
  <p>기본 예제 기준입니다. 전원을 끄고 5.00 V ± 0.05 V 전류 제한 직류 전원 1개, 평상시 열린 순간 버튼 1개, 10 kΩ ± 5% ¼ W 저항 1개와 전압계를 준비하세요.</p>
  <div class="connections">+5 V ─ PB1:0 ╌ PB1:1 ─┬─ VM1:0<br>　　　　　　　　　　 └─ R1 ─ GND</div>
  <p>전원 +를 빨간 레일, −를 파란 레일에 연결합니다. 버튼 양쪽 접점을 브레드보드 중앙 홈 양편에 놓고 한쪽을 +에 연결하세요. 다른 쪽과 같은 줄에 저항 한쪽과 빨간 측정선을, 나머지 저항 끝과 검은 측정선은 −에 꽂으세요.</p>
  <p>4핀 버튼은 전원 연결 전에 연속성 검사로 누를 때만 연결되는 두 접점을 찾으세요. 단자 번호는 예제의 표시입니다. 전원 레일 사이가 단락되지 않았는지 확인한 뒤 전원을 켭니다. 놓으면 0 V ± 0.1 V, 누르면 공급 전압 ± 0.1 V가 예상됩니다.</p>
</details>`;

function summary(rows) {
  const probe=rows.find(r=>r.type==="meter")??rows.find(r=>r.type==="resistor")??rows[0];
  return probe?probe.id+" · "+(probe.volts==null?"—":Number(probe.volts).toFixed(3)+" V"):"측정값 없음";
}

// Validate and recalculate in an independent worker. Closing the dialog also
// stops a long experiment. Imported data never replaces the active workspace.
function replay(record,Solver,done) {
  const {model,nets}=replayModel(record);
  let last;
  const finish=()=>{
    runner.stop();
    const actual=measure(record.circuit,last,nets);
    done(summary(actual)+(JSON.stringify(actual)===JSON.stringify(record.measurements)?" · 일치":" · 측정값 다름"));
  };
  const runner=createRunner(Solver,(frame,error)=>{
    if(error) {runner.stop();done("계산 실패 · "+error.code);return;}
    last=frame;
    if(+record.atNs) runner.advance(record.atNs,record.events);
    else finish();
  },frames=>{last=frames.at(-1);return false;},finish);
  runner.run(model,false);
  return runner.stop;
}

export function exportDialog(modal,state,Solver,file) {
  const {doc,frame,trace,nets,cursor,item,problem,busy}=state;
  let entries=book;
  if(file) {
    if(!Array.isArray(file.entries) || !file.entries.length) throw Error("Empty notebook");
    entries=file.entries.map(readRecord);
  }
  const conversion=spice(doc);
  const disabled=!frame || !!problem || busy;
  const wave=!disabled && item && trace?waveform(trace,item,nets,cursor):[];
  const reason=disabled?"계산을 완료하고 시간축 실험은 일시정지한 뒤 다시 여세요.":
    trace?.start>0?"앞부분을 지운 기록은 재현할 수 없습니다. 초기화하고 전체 보관으로 다시 실행하세요.":"";
  modal(file?"전달받은 실험 기록":"실험 기록 · 내보내기",`<div id="notebook">
    ${file?"":`<h3>${esc(doc.name)}</h3>
    <div class="export-controls">${button("bom","부품표 CSV")}${button("table","측정표 CSV",disabled)}
      ${button("wave",esc(item?.label??item?.id??"")+" 파형 CSV",!wave.length)}${button("spice","ngspice .cir",!!conversion.error)}</div>
    <p>직류 전원·양의 저항·접지·접점의 동작점만 변환합니다. 전압계는 측정 노드로 표시합니다. 칩은 내부 소자로 펴며 배치와 외장은 제외합니다.</p>
    <p class="conversion">${esc(conversion.error??conversion.probes.join(" · "))}</p>
    ${doc.parts.some(p=>p.type==="button")?assembly:""}
    <label>실험 설명 (선택)<textarea id="lab-note" rows="2" placeholder="바꾼 값과 관찰한 결과"></textarea></label>
    <p>${reason}</p>${button("capture","현재 결과 추가",!!reason)}` }
    <h3>실험 목록</h3>
    <p>${file?"항목을 다시 계산해 저장된 측정표와 비교합니다. 현재 작업 중인 회로는 유지됩니다.":"다른 회로를 열어도 이 탭의 목록은 유지됩니다. 탭을 닫기 전에 JSON으로 저장하세요."}</p>
    <div id="lab-items"></div>
    ${file?"":button("save","실험 기록 JSON 저장")}
    </div>`);
  if(!file) {
    const saveCSV=(label,content)=>download(doc.name+" "+label+".csv",content,"text/csv");
    $("bom").onclick=()=>saveCSV("부품표",materials(doc));
    $("table").onclick=()=>saveCSV("측정표",table(measure(doc,frame,nets)));
    $("wave").onclick=()=>saveCSV(item.id+" 파형",waveCSV(item.label??item.id,wave));
    $("spice").onclick=()=>download(doc.name+".cir",conversion.text);
    $("capture").onclick=()=>{
      cancel?.();
      entries.push(capture(state,$("note").value));
      $("note").value="";render();
    };
    $("save").onclick=()=>download("실험 기록.json",JSON.stringify({format:"lab-book/1",entries},null,2),"application/json");
  }
  let cancel;
  const dialog=document.querySelector("#dialog");
  dialog.addEventListener("close",()=>cancel?.(),{once:true});
  function render() {
    if(!file) $("save").disabled=!entries.length;
    $("items").replaceChildren();
    entries.forEach((record,index)=>{
      const row=document.createElement("section");
      const mismatch=record.engine!=="lab-1" || record.model!==1;
      row.innerHTML=`<div><b>${index+1}. ${esc(record.circuit.name)}</b> · ${esc(record.atNs)} ns
        <p>${esc(record.note)}</p><small>${esc(record.engine)} · 모델 ${record.model} · 간격 ${record.stepNs} ns${mismatch?" · 현재 lab-1 모델 1과 다름":""}</small>
        <p role="status"></p></div><button type="button">다시 계산</button>${file?"":'<button type="button">제거</button>'}`;
      const result=row.querySelector("[role=status]");
      if(!file) result.textContent=summary(record.measurements);
      const [run,remove]=row.querySelectorAll("button");
      run.onclick=()=>{
        cancel?.();
        result.textContent="계산 중…";
        const stop=replay(record,Solver,text=>{cancel=null;result.textContent=text;});
        cancel=()=>{stop();result.textContent="중지됨";};
      };
      if(remove) remove.onclick=()=>{cancel?.();entries.splice(index,1);render();};
      $("items").append(row);
    });
  }
  render();
}
