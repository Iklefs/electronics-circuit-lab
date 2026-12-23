import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {examples} from "../workbench/circuit.js";
import {spice} from "../workbench/export.js";

const deck=spice(examples.divider()).text;
const dir=mkdtempSync(join(tmpdir(),"lab-spice-"));
try {
  for(const [ohms,expected] of [[1000,2.5],[2000,3.333]]) {
    const file=join(dir,"divider.cir");
    writeFileSync(file,deck.replace("R2 n2 0 1000","R2 n2 0 "+ohms));
    const report=execFileSync(process.env.NGSPICE_PATH||"ngspice",["-b",file],{encoding:"utf8",timeout:10000});
    const value=Number(report.match(/^\s*n2\s+([-+\d.e]+)\s*$/im)?.[1]);
    assert.ok(Math.abs(value-expected)<=.005,report);
    console.log("OUT-03 PASS",ohms,"Ω",value,"V");
  }
} finally {rmSync(dir,{recursive:true,force:true});}
