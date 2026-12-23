// Storage pins are ordered most significant bit first, like the engine buses.
export const storageTypes=["dff","register","rom"];
export const word=n=>n.toString(2).padStart(4,"0");
export function valueLabel(s,legend) {
  if(s==null) return "—";
  if(s.length===1 || s.includes("X")) return s;
  const n=parseInt(s,2);
  return s+" · "+(legend?.[n] || n);
}
const column=(x,count)=>Array.from({length:count},(_,i)=>[x,(i-(count-1)/2)*32]);
function device(name,ref,inputs,outputs) {
  return {name,ref,pins:[...column(-96,inputs.length),...column(96,outputs.length)],
    leads:[...inputs,...outputs],output:inputs.length};
}
const q=["Q3","Q2","Q1","Q0"];
export const storageCatalog={
  clock:{name:"클록",ref:"CLK",pins:[[64,0]],value:"10",unit:"Hz",field:"주파수"},
  dff:device("D 플립플롭","FF",["D","CLK","EN"],["Q"]),
  register:device("4비트 레지스터","REG",["D3","D2","D1","D0","CLK","EN"],q),
  rom:device("16×4 ROM","ROM",["A3","A2","A1","A0"],q)
};
export function restoreStorage(p) {
  const valid=n=>Number.isInteger(n) && n>=0 && n<=15;
  if(p.type==="rom") {
    if(!Array.isArray(p.words) || p.words.length!==16 || !p.words.every(valid)) throw Error("ROM word");
    const result={words:p.words.slice()};
    if(p.legend!==undefined) {
      if(!Array.isArray(p.legend) || p.legend.length!==16 || !p.legend.every(s=>typeof s==="string")) throw Error("ROM legend");
      result.legend=p.legend.slice();
    }
    return result;
  }
  if(!valid(p.seed) || p.type==="dff" && p.seed>1) throw Error("register");
  return {seed:p.seed};
}
export function storageModel(part,nodes,ground) {
  const {id,type}=part;
  const base={id,type,vcc:"rail",gnd:ground};
  if(type==="rom") return {...base,address:nodes.slice(0,4),q:nodes.slice(4),
    words:Object.fromEntries(part.words.map((value,i)=>[i,word(value)]))};
  if(type==="dff") return {...base,d:nodes[0],clock:nodes[1],enable:nodes[2],q:nodes[3],initial:String(part.seed)};
  return {...base,d:nodes.slice(0,4),clock:nodes[4],enable:nodes[5],q:nodes.slice(6),initial:word(part.seed)};
}
