// A stack is traversed from its tail, starting at the current document. Store
// the splice needed to move to the previous state in either direction.
// Small circuits keep the original snapshot format for older workspaces.
function same(a,b) {
  return a===b || Object.keys(a).length===Object.keys(b).length &&
    Object.keys(a).every(k=>a[k]===b[k]);
}
function difference(from,to) {
  const common=Math.min(from.length,to.length);
  let start=0,end=0;
  while(start<common && same(from[start],to[start])) start++;
  while(start+end<common && same(from.at(-1-end),to.at(-1-end))) end++;
  return {start,remove:from.length-start-end,items:to.slice(start,to.length-end)};
}
function apply(base,{start,remove,items}) {
  if(!Number.isSafeInteger(start) || start<0 || !Number.isSafeInteger(remove) || remove<0 ||
     start+remove>base.length || !Array.isArray(items)) throw Error("Invalid history range");
  return base.slice(0,start).concat(items,base.slice(start+remove));
}

export function historyEntry(base,{doc,view}) {
  if(doc.groups || doc.face || doc.parts.length+doc.wires.length<128) return {doc,view};
  const parts=difference(base.parts,doc.parts),wires=difference(base.wires,doc.wires);
  if(parts.items.length===doc.parts.length && wires.items.length===doc.wires.length) return {doc,view};
  return {delta:{name:doc.name,parts,wires},view};
}
export function historyDocument(base,{doc,delta}) {
  if(!delta) return doc;
  return {format:base.format,name:delta.name,
    parts:apply(base.parts,delta.parts),wires:apply(base.wires,delta.wires)};
}
