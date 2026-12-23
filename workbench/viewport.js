import {pins, route, chipHeight} from "./circuit.js";

function intersects(a,b,box) {
  return Math.max(a.x,b.x)>=box.left && Math.min(a.x,b.x)<=box.right &&
    Math.max(a.y,b.y)>=box.top && Math.min(a.y,b.y)<=box.bottom;
}

// Pin connectivity belongs to the whole circuit, including terminals beyond
// the viewport. Test each routed segment so long wires remain selectable.
export function layout(doc) {
  const endpoints=new Map(),linked=new Set(),edges=new Map();
  const symbols=doc.parts.map(part=>{
    const terminals=pins(part);
    for(const pin of terminals) {
      if(doc.ports?.has(pin.key)) pin.portName=doc.ports.get(pin.key);
      endpoints.set(pin.key,pin);
      edges.set(pin.key,[]);
    }
    return {part,terminals};
  });
  const routes=doc.wires.map(wire=>{
    const {a,b}=wire;
    linked.add(a);linked.add(b);
    const entry={wire,points:route(endpoints.get(a),endpoints.get(b))};
    edges.get(a).push(entry);
    edges.get(b).push(entry);
    return entry;
  });
  let last;
  function move(part) {
    const changed=new Set();
    for(const pin of pins(part)) {
      Object.assign(endpoints.get(pin.key),pin);
      for(const entry of edges.get(pin.key)) changed.add(entry);
    }
    for(const entry of changed) {
      const {a,b}=entry.wire;
      entry.points=route(endpoints.get(a),endpoints.get(b));
    }
    last=null;
  }
  function windowAt({x,y,k},width,height) {
    const overview=k<0.22;
    const w=width/2/k,h=height/2/k;
    const left=x-w,right=x+w,top=y-h,bottom=y+h;
    if(last && last.overview===overview && last.left<=left && last.right>=right &&
        last.top<=top && last.bottom>=bottom && last.scale/2<=k && last.scale*2>=k) return last;
    const pad=Math.max(64,Math.min(width,height)/4)/k;
    const box={left:left-pad,right:right+pad,top:top-pad,bottom:bottom+pad};
    const visible=symbols.filter(({part:p})=>{
      if(p.type==="chip") {
        const size=chipHeight(p)+110;
        return p.x>=box.left-size && p.x<=box.right+size && p.y>=box.top-size && p.y<=box.bottom+size;
      }
      const extent=144+(p.value?.length??0)*12;
      return p.x>=box.left-extent && p.x<=box.right+extent && p.y>=box.top-144 && p.y<=box.bottom+144;
    });
    const wires=routes.filter(({points})=>{
      for(let i=1;i<points.length;i++) if(intersects(points[i-1],points[i],box)) return true;
      return false;
    });
    last={...box,scale:k,overview,visible,wires,linked,endpoints};
    return last;
  }
  return {windowAt,move,endpoints};
}
