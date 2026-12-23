const paths = {
  down:"m6 9 6 6 6-6", edit:"M13 6 18 11 M4 15 17 2 22 7 9 20 3 21Z",
  new:"M14 2H6Q4 2 4 4V20Q4 22 6 22H18Q20 22 20 20V8L14 2V8H20M8 15H16M12 11V19",
  folder:"M3 18V6Q3 4 5 4H10L12 7H19Q21 7 21 9V10M3 19 6 11H22L19 20H4Q3 20 3 19Z",
  save:"M5 3H16L21 8V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM8 3V9H15V3M7 21V14H17V21",
  play:"M6 4 20 12 6 20Z", pause:"M7 5H10V19H7ZM14 5H17V19H14Z",
  left:"M4 4H20Q21 4 21 5V19Q21 20 20 20H4Q3 20 3 19V5Q3 4 4 4ZM9 4V20",
  right:"M4 4H20Q21 4 21 5V19Q21 20 20 20H4Q3 20 3 19V5Q3 4 4 4ZM15 4V20",
  search:"M17 10A7 7 0 1 1 3 10 7 7 0 1 1 17 10M15 15 21 21",
  multi:"M3 8V3H8M16 3H21V8M3 16V21H8M16 21H21V16M8 12H16M12 8V16",
  select:"M5 3 20 13 13 14 9 21Z",
  hand:"M7 13V6a1.7 1.7 0 0 1 3.4 0V10 4a1.7 1.7 0 0 1 3.4 0V10 5.5a1.7 1.7 0 0 1 3.4 0V11 8a1.7 1.7 0 0 1 3.4 0V14C20.6 25 10 23 7 19L3 13Q2 10 5 11Z",
  wire:"M8 17H10Q12 17 12 15V9Q12 7 14 7H16M3 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M16 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  undo:"M9 5 3 11 9 17 M4 11H14Q21 11 21 18",
  redo:"M15 5 21 11 15 17 M20 11H10Q3 11 3 18",
  rotate:"M3 12a9 9 0 1 0 3-7L3 8M3 2V8H9",
  duplicate:"M9 9H21V21H9ZM15 6V3H3V15H6",
  delete:"M3 6H21M9 6V3H15V6M5 6 6 21H18L19 6M10 10V17M14 10V17",
  plus:"M5 12H19M12 5V19",minus:"M5 12H19",fit:"M3 9V4H8M16 4H21V9M21 15V20H16M8 20H3V15",
  keyboard:"M2 5H22V19H2ZM6 9h.2M10 9h.2M14 9h.2M18 9h.2M6 12h.2M10 12h.2M14 12h.2M18 12h.2M9 15H15",
  close:"M6 6 18 18M18 6 6 18",check:"M4 12 10 18 20 6",
  cloud:"M7 18H6a4 4 0 0 1-.7-8A7 7 0 0 1 19 10a4 4 0 0 1-1 8M8 14l3 3 5-6",
  bulb:"M9 18C9 14 5 14 5 9a7 7 0 0 1 14 0C19 14 15 14 15 18ZM10 21H14",
  chip:"M5 5H19V19H5ZM9 9H15V15H9ZM9 2V5M15 2V5M9 19V22M15 19V22M2 9H5M2 15H5M19 9H22M19 15H22",
  sliders:"M3 8H7M11 8H21M3 16H13M17 16H21M7 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  pulse:"M2 12H7L10 4 14 20 17 12H22",
  warn:"M12 3 2 20H22ZM12 9V13M12 16v.1",
};
export const icon = (name,w=20)=>`<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="${["play","pause"].includes(name)?"currentColor":"none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;

const path = d => `<path d="${d}"/>`;
const box = (x,y,w,h,r=6) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="white"/>`;
const dot = (x,y,r=4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;

// Symbols use local coordinates. Their labels stay upright after rotation.
export function symbol(type, on=false, level="X") {
  switch (type) {
    case "dc":return path("M-64 0H-32M32 0H64") + '<circle r="32" fill="white"/>'+path("M-14 -8V8M-22 0H-6M14 -8V8");
    case "capacitor":return path("M-64 0H-8M-8 -29V29M8 -29V29M8 0H64M-30 -17H-16M-23 -24V-10");
    case "clock":return box(-40,-28,80,56)+path("M40 0H64M-26 12H-14V-12H0V12H14V-12H26");
    case "dff": case "register": case "rom":return box(-38,-32,76,64)+path("M-64 -16H-38M-64 16H-38L-28 22L-38 28M38 -16H64M38 16H64M-19 0H-6V-13H7V0H20");
    case "pulse":return path("M-64 0H-32M32 0H64")+'<circle r="32" fill="white"/>'+path("M-21 11H-12V-11H8V11H21M-48 -20V-8M-54 -14H-42");
    case "resistor":return path("M-64 0H-40L-32 -16 -16 16 0 -16 16 16 32 -16 40 0H64");
    case "dial":return symbol("resistor")+path("M-28 30L26 -30H12M26 -30V-16");
    case "light":return symbol("resistor")+path("M-32 -34L-18 -20V-31M-18 -20H-29M-8 -34L6 -20V-31M6 -20H-5");
    case "button":return path("M-64 0H-23M23 0H64")+dot(-23,0,5)+dot(23,0,5)+
      path(on?"M-28 0H28M0 0V-16M-16 -16H16":"M-28 -12H28M0 -12V-28M-16 -28H16");
    case "buzzer":return path("M-48 0H-22V-12H-10L8 -28V28L-10 12H-22V0")+
      path(level==="1"?"M17 -12Q31 0 17 12M26 -22Q50 0 26 22":"M19 -8L35 8M35 -8L19 8");
    case "meter":return path("M-64 0H-44")+box(-44,-24,94,48)+
      '<text class="digits" y="5" x="3" text-anchor="middle" stroke="none" fill="currentColor">'+level+'</text>';
    case "switch":return path("M-64 0H-25M25 0H64")+dot(-25,0,5)+dot(25,0,5)+path(on?"M-25 0H25":"M-25 0 21 -22");
    case "led":return path("M-64 0H-19M19 0H64M19 -23V23")+
      '<path d="M-19 -23 19 0 -19 23Z" fill="'+(on?"#19d399":"white")+'"/>'+
      path("M-8 -30 8 -46H-1M8 -46V-37M10 -30 26 -46H17M26 -46V-37");
    case "ground":return path("M0 0V22M-22 22H22M-14 31H14M-6 40H6");
    case "junction":return dot(0,0,7);
    case "input":case "probe":return path(type==="input"?"M28 0H48":"M-48 0H-28")+box(-28,-23,56,46,10)+
      `<text transform="rotate(0)" text-anchor="middle" y="10" font-size="30" stroke="none" fill="currentColor">${level}</text>`;
    case "repeat":return path("M-64 0H-38M-24 -36H48V16M-34 -28H38V24")+
      box(-40,-20,70,52)+path("M-26 6H-20L-9 -6V18L-20 6M6 6H18")+'<circle cx="-4" cy="6" r="5"/>';
    case "not":return path("M-64 0H-28V-32L26 0 -28 32V0M42 0H64")+'<circle cx="34" r="8"/>';
    case "and":return path("M-64 -16H-28M-64 16H-28M-28 -32H0A32 32 0 0 1 0 32H-28ZM32 0H64");
    case "xor":case "or":return path("M-64 -16H-21M-64 16H-21M-29 -32Q-8 0 -29 32Q16 32 36 0Q16 -32 -29 -32ZM36 0H64")+
      (type==="xor"?path("M-41 -32Q-20 0 -41 32"):"");
  }
}
export function glyph(type) {
  const view = {ground:"-46 -14 92 68",junction:"-46 -32 92 64",input:"-58 -38 116 76",probe:"-58 -38 116 76",led:"-70 -59 140 96"};
  const d = type==="junction" ? path("M-37 0H37M0 -28V28") : "";
  return `<svg class="glyph" viewBox="${view[type]||"-69 -43 138 86"}" fill="none" stroke="currentColor" stroke-width="${type==="junction"||type==="ground"?4:5.7}" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${d}${symbol(type,false,type==="input"?"1":"0")}</svg>`;
}
