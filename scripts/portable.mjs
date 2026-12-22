import { build } from "vite";
import { mkdir, writeFile } from "node:fs/promises";

const {output} = await build({configFile:false,base:"./",build:{write:false}});
const page = output.find(file=>file.fileName==="index.html").source;
const js = output.find(file=>file.type==="chunk" && file.isEntry);
const css = output.find(file=>file.fileName.endsWith(".css"));
if (output.length!==3 || !css || !js || js.imports.length || js.dynamicImports.length) {
  throw Error("The portable edition needs a single self-contained JS and CSS bundle.");
}
const html = page
  .replace(/<script [^>]*src="[^"]+"[^>]*><\/script>/, () =>
    '<script type="module">'+js.code.replaceAll("</script", "<\\/script")+'</script>')
  .replace(/<link rel="stylesheet"[^>]*>/, () => "<style>"+css.source+"</style>");
if (!html.includes("<style>") || !html.includes('<script type="module">')) throw Error("Inlining failed");
await mkdir("dist", { recursive:true });
await writeFile("dist/CircuitLab.html",html);
