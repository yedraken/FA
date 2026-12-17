import test from "node:test";
import assert from "node:assert/strict";
import { drawingMode, assertIllustration } from "../src/lib/media/drawingIntent";
import { parseLiving } from "../src/lib/media/living";

test("short requests for physical anatomy select the interactive renderer", () => {
  for (const text of ["kidney anatomy","ANATOMY of the heart","cross-section of a leaf","structure of a cell","adrenal histology","lung anatomy without a flowchart"]) {
    assert.equal(drawingMode(text), "living", text);
  }
});
test("explicit formats, reference copying and manual choices take precedence", () => {
  for (const text of ["kidney anatomy flowchart","concept map of kidney anatomy","glycolysis","renal blood flow"]) {
    assert.equal(drawingMode(text), "structured", text);
  }
  assert.equal(drawingMode("Recreate this diagram exactly: Anatomy", "auto", true), "structured");
  for (const mode of ["structured","freeform","reaction","living"] as const)
    assert.equal(drawingMode("kidney anatomy", mode), mode);
});
test("box columns are rejected, real contours allowed",()=>{
  const parts=[0,1,2,3].map(i=>({id:String(i),name:"Part "+i,form:"contour",points:[[0,i*100],[80,i*100],[80,i*100+80],[0,i*100+80]]}));
  assert.throws(()=>assertIllustration(parseLiving({parts})),/box diagram/);
  assert.doesNotThrow(()=>assertIllustration(parseLiving({parts:parts.map(p=>({...p,points:[...p.points,[12,49]]}))})));
});
