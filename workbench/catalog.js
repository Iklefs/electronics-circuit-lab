import {storageCatalog} from "./sequential.js";
const two = [[-64, 0], [64, 0]];
const logic = [[-64, -16], [-64, 16], [64, 0]];
const single = [[0, 0]];

export const catalog = {
  dc:       { name:"직류 전원", ref:"V", pins:two, value:"5", unit:"V", field:"전압", rotation:1 },
  resistor: { name:"저항", ref:"R", pins:two, value:"330", unit:"Ω", field:"저항값" },
  switch:   { name:"스위치", ref:"SW", pins:two, bit:false },
  led:      { name:"LED", search:"빛 밝기", ref:"D", pins:two, value:"2", unit:"V", field:"순방향 전압", rotation:1 },
  ground:   { name:"접지", ref:"GND", pins:single },
  junction: { name:"접점", ref:"J", pins:single },
  capacitor:{ name:"커패시터", ref:"C", pins:two, value:"100 µ", unit:"F", field:"정전 용량", rotation:1, voltages:{initial:"0"} },
  pulse:    { name:"펄스 전원", ref:"P", pins:two, value:"10", unit:"Hz", field:"주파수", rotation:1, voltages:{high:"5",low:"0"} },
  input:    { name:"논리 입력", pinRole:"입력", ref:"IN", pins:[[48,0]], bit:false },
  probe:    { name:"논리 출력", pinRole:"출력", search:"출력 표시", ref:"OUT", pins:[[-48,0]] },
  not:      { name:"NOT", ref:"U", pins:two },
  and:      { name:"AND", ref:"U", pins:logic },
  or:       { name:"OR", ref:"U", pins:logic },
  repeat:   { name:"반복 모듈", ref:"B", pins:[[-64,0]] },
  button:   { name:"순간 버튼", ref:"PB", pins:two, search:"누르기 푸시 버튼" },
  dial:     { name:"가변저항", ref:"RV", pins:two, setting:0, field:"다이얼", search:"돌리기 다이얼 밝기" },
  light:    { name:"조도 센서", ref:"LDR", pins:two, setting:100, field:"주변 밝기", search:"빛 광원 가리기" },
  buzzer:   { name:"부저", ref:"BZ", pins:[[-48,0]], search:"소리 듣기" },
  meter:    { name:"숫자 표시", ref:"VM", pins:[[-64,0]], search:"전압계 전압 측정" },
  ...storageCatalog,
  xor:      { name:"XOR", ref:"U", pins:logic },
};

export const resistance = part=>part.type==="dial"?150+10*part.setting:180+100*(100-part.setting);
