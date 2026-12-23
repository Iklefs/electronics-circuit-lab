// Generate an ordinary editable workbench file. The application loads only
// the resulting JSON. There is no CPU opcode interpreter or game state.
import {writeFileSync} from "node:fs";
import {make,restore} from "../workbench/circuit.js";
import {preview,packageParts} from "../workbench/modules.js";
const doc={format:"circuit-lab/1",name:"한 칸 더",parts:[],wires:[]};
const sections=new Map(),nets=new Map(),signals=new Map();
function add(section,type,id,x,y,leads,settings={}) {
  doc.parts.push(make(type,id,x,y,settings));
  if(!sections.has(section)) sections.set(section,[]);
  sections.get(section).push(id);
  leads.forEach((net,i)=>{
    const pin=id+":"+i;
    signals.set(pin,net);
    if(!nets.has(net)) nets.set(net,[]);
    nets.get(net).push(pin);
  });
}
const bus=name=>[3,2,1,0].map(i=>name+i);
const table=fn=>Array.from({length:16},(_,i)=>fn(i));
add("board","dc","V1",-560,0,["V","0"]);
add("board","ground","GND1",-560,304,["0"]);
add("board","button","PB1",-352,-208,["V","A"],{caption:"A"});
add("board","button","PB2",-352,48,["V","B"],{caption:"B"});
add("board","resistor","R1",-208,-96,["A","0"],{rotation:1,value:"10 k"});
add("board","resistor","R2",-176,176,["B","0"],{rotation:1,value:"10 k"});
add("board","clock","CLK1",-32,208,["CLK"]);

// A button edge toggles a bit. Comparing it with the last acknowledged
// value retains a short press even when simulation time is paused.
for(const [i,key] of ["A","B"].entries()) {
  const y=i*384;
  add("input","dff","FF"+(4+2*i),0,y,["not"+key,key,"HIGH","lat"+key]);
  add("input","not","U"+(2+i),0,y-160,["lat"+key,"not"+key]);
  add("input","dff","FF"+(5+2*i),288,y,["lat"+key,"CLK","READ","old"+key]);
  add("input","xor","U"+(4+i),544,y,["lat"+key,"old"+key,"req"+key]);
}
add("input","or","U6",800,192,["reqA","reqB","REQ"]);
add("input","input","IN1",-240,192,["HIGH"],{bit:true});

// Microcode address = 0, request, PC1, PC0. Each word drives
// ADD, OUT, next PC1, next PC0. The last pin also strobes READ.
add("control","ground","GND2",-272,-176,["Z"]);
add("control","dff","FF1",-256,16,["next1","CLK","ONE","pc1"],{caption:"PC1"});
add("control","dff","FF2",-256,208,["READ","CLK","ONE","pc0"],{caption:"PC0"});
add("control","input","IN2",-512,112,["ONE"],{bit:true});
add("control","rom","ROM1",80,0,["Z","REQ","pc1","pc0","ADD","OUT","next1","READ"],
  {caption:"제어",legend:table(i=>({0:"대기",1:"READ",10:"ADD",4:"OUT"})[i]??""),words:table(i=>[0,10,4,0,1,10,4,0][i]??0)});

// Ripple-carry adder built out of standard gates. U1 and U7 see the
// same low bits, so replacing U1 leaves the carry path untouched.
add("alu","xor","U1",0,0,["a0","b0","s0"],{caption:"S0"});
add("alu","and","U7",0,160,["a0","b0","c1"]);
for(let i=1;i<4;i++) {
  const n=8+(i-1)*5, y=416*i;
  add("alu","xor","U"+n,0,y,["a"+i,"b"+i,"h"+i]);
  add("alu","and","U"+(n+1),0,y+160,["a"+i,"b"+i,"g"+i]);
  add("alu","xor","U"+(n+2),272,y,["h"+i,"c"+i,"s"+i]);
  add("alu","and","U"+(n+3),272,y+160,["h"+i,"c"+i,"p"+i]);
  add("alu","or","U"+(n+4),528,y+160,["g"+i,"p"+i,"c"+(i+1)]);
}
add("cpu","ground","GND3",-736,-224,["zero"]);
add("cpu","rom","ROM2",-496,-128,["zero","zero","reqB","reqA",...bus("data")],
  {caption:"이동량",words:table(i=>[0,1,2,2][i]??0)});
add("cpu","register","REG2",-160,-128,[...bus("data"),"CLK","READ",...bus("b")],{caption:"피연산자"});
add("cpu","register","REG1",-160,256,[...bus("s"),"CLK","ADD",...bus("a")],{seed:3,caption:"ACC"});
add("cpu","register","REG3",576,256,[...bus("a"),"CLK","OUT",...bus("q")],{seed:3,caption:"출력"});
add("cpu","dff","FF3",576,-144,["c4","CLK","ADD","carry"],{caption:"자리올림"});
add("cpu","probe","OUT1",816,-144,["carry"]);

// Two ROMs decode the lower three output bits, repeating at address 8.
for(let i=0;i<2;i++) add("display","rom","ROM"+(i+3),-416,256+i*960,
  [...bus("q"),...[3,2,1,0].map(j=>"lamp"+(j+4*i))],
  {words:table(n=>Math.floor(n%8/4)===i?1<<(n%4):0)});
for(let i=0;i<8;i++) {
  const y=i*240;
  add("display","resistor","R"+(i+3),-80,y,["lamp"+i,"anode"+i]);
  add("display","led","D"+(i+1),176,y,["anode"+i,"ret"+i],{rotation:0,caption:i===4?"★4":String(i)});
  add("display","ground","GND"+(i+4),320,y,["ret"+i]);
}
add("display","input","IN3",480,688,["EN"],{bit:true});
add("display","dff","FF8",544,912,["lamp4","CLK","EN","prev"]);
add("display","not","U23",800,912,["prev","new"]);
add("display","and","U24",1040,1056,["new","lamp4","tone"]);
add("display","buzzer","BZ1",1280,1056,["tone"]);

// Fan out inside each package first, so removing one external wire
// really disconnects its entire port, including after a chip is unfolded.
for(const pins of nets.values()) {
  function connect(ids) {
    const members=new Set(ids);
    const group=pins.filter(pin=>members.has(pin.split(":")[0]));
    for(const b of group.slice(1)) {
      doc.wires.push({id:"W"+(doc.wires.length+1),a:group[0],b});
      pins.splice(pins.indexOf(b),1);
    }
  }
  for(const ids of sections.values()) connect(ids);
  connect(["input","control","cpu","alu"].flatMap(k=>sections.get(k)));
  connect(doc.parts.map(p=>p.id));
}
function fold(section,name,x,y,inputs,outputs) {
  const ids=sections.get(section);
  const order=[...inputs,...outputs];
  const ports=preview(doc,ids).ports.map(port=>{
    const name=signals.get(port.pin);
    if(!order.includes(name)) throw Error(section+" "+name);
    return {...port,name,role:inputs.includes(name)?"입력":"출력"};
  }).sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name));
  const group=packageParts(doc,ids,name,ports);
  Object.assign(group,{x,y});
  return group.id;
}
sections.get("cpu").push(
  fold("input","입력 기억",-976,-128,["A","B","CLK","READ"],["reqA","reqB","REQ"]),
  fold("control","명령 제어",-800,288,["REQ","CLK"],["READ","ADD","OUT"]),
  fold("alu","4비트 ALU",224,-16,[...bus("a"),...bus("b")],[...bus("s"),"c4"]));
fold("cpu","4비트 CPU",160,0,["A","B","CLK"],bus("q"));
fold("display","표시와 소리",624,0,[...bus("q"),"CLK"],[]);
// Each set of children occupies its own area of the same sheet. Unpacking
// any combination of chips keeps the exposed components separately editable.
for(const [section,dx,dy] of [
  ["input",-2080,688],["control",-1456,1440],["alu",32,1488],
  ["cpu",160,832],["display",1600,0],
]) {
  const members=new Set(sections.get(section));
  for(const p of [...doc.parts,...doc.groups]) {
    if(members.has(p.id)) {p.x+=dx;p.y+=dy;}
  }
}
doc.face=["PB1","PB2",...Array.from({length:8},(_,i)=>"D"+(i+1)),"REG3","FF3","ROM1","ROM2","REG1","REG2"];
writeFileSync(new URL("../workbench/examples/one-more.json",import.meta.url),JSON.stringify(restore(doc),null,2)+"\n");
