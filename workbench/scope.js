import {indexAt} from "./trace.js";
import {format} from "./draw.js";

const $=selector=>document.querySelector(selector);
const ms=ns=>Number((ns/1e6).toFixed(6))+" ms";
const voltage=v=>v==null?"—":format(v,"V");

export function setupScope(clock) {
  const canvas=$("#wave"),slider=$("#cursor");
  let bounds;
  $("#speed").onchange=e=>clock.setSpeed(parseFloat(e.target.value));
  $("#retention").onchange=e=>clock.retain(Number(e.target.value));
  $("#window").onchange=()=>clock.show();
  slider.oninput=()=>clock.seek(Number(slider.value));
  function pick(event) {
    if(!bounds || clock.pending || clock.playing) return;
    const x=event.clientX-canvas.getBoundingClientRect().left;
    const {left,width,start,span}=bounds;
    clock.seek(Math.round(start+(x-left)/width*span));
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);pick(e);};
  canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId)) pick(e);};
  new ResizeObserver(()=>{if(clock.trace && canvas.clientWidth) clock.show();}).observe(canvas);

  return function update(item,nets,error) {
    const {trace,cursor,playing,pending,rate}=clock;
    const disabled=!trace || playing || pending || !!error;
    $("#retention").disabled=!!clock.reviewing || playing && clock.replay;
    $('[data-cmd="stop-time"]').disabled=clock.stopped || !!error;
    $('[data-cmd="step"]').disabled=disabled || clock.stopped;
    $('[data-cmd="cycle"]').disabled=$('[data-cmd="cycles"]').disabled=disabled || clock.stopped;
    $('[data-cmd="replay"]').disabled=disabled || clock.stopped || !trace.end;
    $("#time").textContent=ms(cursor);
    $("#rate").textContent=clock.stopped?(trace?"중지 · 마지막 "+ms(trace.end):"측정 전 중지"):error?"마지막 정상 시각":playing&&rate!==null?"실제 "+rate.toFixed(2)+"×":clock.mode;
    if($("#scope").hidden) return;
    const end=trace?.end??0;
    slider.disabled=disabled || !end;
    slider.min=String(trace?.start??0);
    slider.max=String(end);
    slider.value=String(cursor);
    slider.setAttribute("aria-valuetext",ms(cursor));
    const signal=item && trace?.signal(item,nets);
    $("#channel").textContent=item?(item.label??item.id)+" 전압":"부품 선택";
    const i=signal?indexAt(signal.times,cursor):-1;
    const raw=i<0?null:signal.volts(i);
    $("#reading").textContent=raw==null?"측정 불가":Number.isFinite(Number(raw)) && Math.abs(Number(raw))>=0.01 && Math.abs(Number(raw))<1000
      ?Number(raw).toFixed(3)+" V":voltage(raw);
    $("#reading").title=raw==null?"":raw+" V";
    $("#edges").textContent=signal && item.type==="pulse"?"전환 "+signal.edges+"회":"";
    bounds=plot(canvas,signal,cursor,end,Number($("#window").value),trace?.start??0);
  };
}

function plot(canvas,signal,cursor,end,windowNs,earliest) {
  const w=canvas.clientWidth,h=canvas.clientHeight,ratio=window.devicePixelRatio||1;
  if(!w || !h) return;
  if(canvas.width!==Math.round(w*ratio)) canvas.width=Math.round(w*ratio);
  if(canvas.height!==Math.round(h*ratio)) canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext("2d");
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,w,h);
  if(!signal) return;
  const span=windowNs||end-earliest||1;
  const start=Math.max(earliest,Math.min(cursor-span/2,end-span));
  const stop=Math.min(start+span,end);
  const left=60,width=Math.max(1,w-left-12),top=14,bottom=h-24;
  const x=ns=>left+(ns-start)/span*width;
  const {times,volts}=signal;
  const first=indexAt(times,start),last=indexAt(times,stop);
  let low=0,high=0;
  const points=[];
  for(let i=first;i<=last;i++) {
    const raw=volts(i),v=raw==null?NaN:Number(raw);
    if(Number.isFinite(v)) {low=Math.min(low,v);high=Math.max(high,v);}
    points.push(v);
  }
  if(low===high) high=5;
  const y=v=>bottom-(v-low)/(high-low)*(bottom-top);
  ctx.strokeStyle="#d7dfe8";
  ctx.lineWidth=1;
  ctx.beginPath();
  for(let i=0;i<=4;i++) {
    const xx=left+i*width/4,yy=top+i*(bottom-top)/4;
    ctx.moveTo(xx,top);ctx.lineTo(xx,bottom);
    ctx.moveTo(left,yy);ctx.lineTo(left+width,yy);
  }
  ctx.stroke();
  ctx.font="12px monospace";
  ctx.fillStyle="#516174";
  ctx.textAlign="right";
  ctx.fillText(voltage(high),left-6,top+4,left-9);
  ctx.fillText(voltage(low),left-6,bottom+3,left-9);
  ctx.fillText(ms(start+span),w-6,h-6,width/2);
  ctx.textAlign="left";
  ctx.fillText(ms(start),left,h-6,width/2);
  // Draw both sides of every edge. A pulse narrower than a pixel still
  // contributes its maximum and minimum to that column.
  ctx.strokeStyle="#244c69";
  ctx.lineWidth=2;
  ctx.beginPath();
  let connected=false;
  for(let j=0;j<points.length;j++) {
    const v=points[j],i=first+j;
    if(!Number.isFinite(v)) {connected=false;continue;}
    const xx=x(Math.max(start,times[i]));
    if(connected) ctx.lineTo(xx,y(v)); else ctx.moveTo(xx,y(v));
    ctx.lineTo(x(Math.min(stop,times[i+1]??stop)),y(v));
    connected=true;
  }
  ctx.stroke();
  ctx.strokeStyle="#2252cf";
  ctx.lineWidth=1.5;
  ctx.beginPath();ctx.moveTo(x(cursor),top-4);ctx.lineTo(x(cursor),bottom+4);ctx.stroke();
  const v=points[indexAt(times,cursor)-first];
  if(Number.isFinite(v)) {
    ctx.fillStyle="#2252cf";
    ctx.beginPath();ctx.arc(x(cursor),y(v),4,0,2*Math.PI);ctx.fill();
  }
  return {left,width,start,span};
}
