// Validates that generated app.js is syntactically valid JavaScript.
//
// app.js is assembled from string templates and schema-derived action snippets
// in generators.cc. This uses the webcc binary to generate app.js for a range of
// feature combinations and syntax-checks each with `new vm.Script`, so a
// malformed JS action is caught in CI rather than at runtime in the browser.
//
// Usage: node tests/js/check_js.mjs <path-to-webcc-binary> <repo-root>
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";

const [, , webccBin, repoRoot] = process.argv;
if (!webccBin || !repoRoot) {
  console.error("usage: node check_js.mjs <webcc-binary> <repo-root>");
  process.exit(2);
}

// Feature programs chosen to exercise different generator paths:
// void commands, return-value imports, event delegation, string args, floats.
const cases = {
  canvas: `#include "webcc/canvas.h"
int main(){ auto c=webcc::canvas::create_canvas("c",640,480);
  auto x=webcc::canvas::get_context_2d(c);
  webcc::canvas::fill_rect(x,0,0,100,100);
  webcc::canvas::fill_text(x,"hi",10,10); }`,

  dom_events: `#include "webcc/dom.h"
int main(){ auto b=webcc::dom::get_body();
  auto i=webcc::dom::create_element("input");
  webcc::dom::add_input_listener(i);
  webcc::dom::add_click_listener(i);
  webcc::dom::append_child(b,i); }`,

  webgl: `#include "webcc/webgl.h"
#include "webcc/canvas.h"
int main(){ auto c=webcc::canvas::create_canvas("c",640,480);
  auto gl=webcc::canvas::get_context_webgl(c);
  webcc::webgl::clear_color(gl,0,0,0,1);
  webcc::webgl::clear(gl,16384); }`,

  websocket: `#include "webcc/websocket.h"
int main(){ auto ws=webcc::websocket::connect("wss://x");
  webcc::websocket::send(ws,"hello"); }`,

  // Subprotocols, binary send, close code/reason, state getters
  websocket_full: `#include "webcc/websocket.h"
int main(){ namespace w=webcc::websocket;
  auto ws=w::connect("wss://x","chat, other");
  auto ws2=w::connect("wss://y"); w::close(ws2);
  if (w::get_ready_state(ws)==w::ReadyState::OPEN) w::close(ws);
  uint8_t b[3]={1,2,3};
  w::send_binary(ws,webcc::bytes_view(b,3));
  w::get_ready_state(ws); w::get_buffered_amount(ws);
  w::get_protocol(ws); w::get_extensions(ws); w::get_url(ws);
  w::close_with_code(ws,1000,"bye"); w::close(ws); }`,

  // Pointer listener: event helper, coalesced samples, immediate update
  pointer: `#include "webcc/dom.h"
int main(){ auto el=webcc::dom::create_element("canvas");
  webcc::dom::append_child(webcc::dom::get_body(),el);
  namespace d=webcc::dom;
  d::add_pointer_listener(el,d::PointerFlags::CAPTURE|d::PointerFlags::COALESCED|d::PointerFlags::NO_SCROLL);
  webcc::dom::remove_pointer_listener(el); }`,

  // Keyboard with mods/repeat/key and shortcut blocking
  keyboard: `#include "webcc/input.h"
int main(){ webcc::input::init_keyboard();
  webcc::input::prevent_key(83,webcc::input::Mods::CTRL); webcc::input::allow_key(83,webcc::input::Mods::CTRL); }`,

  // Wheel listener with Safari gesture fallback
  wheel: `#include "webcc/dom.h"
int main(){ auto el=webcc::dom::create_element("canvas");
  webcc::dom::add_wheel_listener(el,static_cast<webcc::dom::WheelFlags>(3)); webcc::dom::remove_wheel_listener(el); }`,

  // Scroll listener: one event per frame with the scroll offsets
  scroll: `#include "webcc/dom.h"
int main(){ auto el=webcc::dom::create_element("div");
  webcc::dom::add_scroll_listener(el); webcc::dom::remove_scroll_listener(el); }`,

  // One-shot timer and canvas export
  timer: `#include "webcc/system.h"
#include "webcc/canvas.h"
int main(){ auto t=webcc::system::set_timeout(250); webcc::system::clear_timeout(t);
  auto c=webcc::canvas::create_canvas("c",8,8); auto s=webcc::canvas::to_data_url(c,"image/png",0.9);
  auto b=webcc::canvas::to_bytes(c,"image/png",0.9); return (int)s.size()+(int)b.size(); }`,

  // Resize observer and devicePixelRatio
  resize: `#include "webcc/dom.h"
#include "webcc/system.h"
int main(){ auto el=webcc::dom::create_element("canvas");
  webcc::dom::observe_resize(el); webcc::dom::unobserve_resize(el);
  return (int)webcc::system::get_device_pixel_ratio(); }`,

  // RET:bytes and the blobs map
  blob: `#include "webcc/blob.h"
int main(){ namespace b=webcc::blob;
  uint8_t d[3]={1,2,3};
  auto h=b::create(webcc::bytes_view(d,3));
  b::size(h); auto r=b::read(h); auto t=b::take(h); b::free(h);
  return (int)(r.size()+t.size()); }`,

  // idb events carry Blob handles
  idb: `#include "webcc/idb.h"
int main(){ namespace i=webcc::idb;
  uint8_t d[3]={1,2,3};
  auto db=i::open("t");
  i::put(db,"k",webcc::bytes_view(d,3)); i::get(db,"k");
  i::remove(db,"k"); i::keys(db); i::close(db); i::drop("t"); }`,

  // binary fetch: bytes param with a default, fetches + blobs maps
  fetch_binary: `#include "webcc/fetch.h"
int main(){ uint8_t d[2]={1,2};
  auto r=webcc::fetch::request("PUT","/x","{}",webcc::bytes_view(d,2));
  webcc::fetch::request("GET","/y"); webcc::fetch::abort(r); }`,

  clipboard: `#include "webcc/clipboard.h"
int main(){ webcc::clipboard::write_text("hi"); webcc::clipboard::init_paste(1); }`,

  files: `#include "webcc/files.h"
#include "webcc/dom.h"
int main(){ uint8_t d[2]={1,2};
  webcc::files::open(".txt",1); webcc::files::save("a.bin","",webcc::bytes_view(d,2));
  auto el=webcc::dom::create_element("div");
  webcc::dom::add_drop_listener(el); webcc::dom::remove_drop_listener(el); }`,

  image: `#include "webcc/image.h"
#include "webcc/blob.h"
int main(){ uint8_t d[2]={1,2};
  auto b=webcc::blob::create(webcc::bytes_view(d,2));
  auto i=webcc::image::from_blob(b,"image/png"); webcc::image::load("/a.png");
  webcc::image::free(i); }`,

  focus_style: `#include "webcc/dom.h"
int main(){ auto el=webcc::dom::create_element("div");
  webcc::dom::set_style(el,"left","1px"); webcc::dom::focus(el,1); webcc::dom::blur(el);
  webcc::dom::add_focus_listener(el); webcc::dom::remove_focus_listener(el);
  return (int)webcc::dom::get_property(el,"innerText").length(); }`,

  lifecycle: `#include "webcc/system.h"
int main(){ webcc::system::init_lifecycle(); webcc::system::init_visibility_change();
  return webcc::system::is_online(); }`,

  canvas_cache: `#include "webcc/canvas.h"
int main(){ namespace c=webcc::canvas;
  auto v=c::create_canvas("v",100,100); auto ctx=c::get_context_2d(v);
  auto t=c::create_canvas("",10,10); c::draw_image(ctx,t,0,0);
  c::draw_image_scaled(ctx,t,0,0,20,20); c::draw_image_full(ctx,t,0,0,5,5,0,0,10,10);
  c::free(t); }`,

  pdf: `#include "webcc/pdf.h"
#include "webcc/blob.h"
#include "webcc/canvas.h"
int main(){ namespace p=webcc::pdf; uint8_t d[2]={1,2};
  p::set_library("pdf.min.mjs","pdf.worker.min.mjs");
  auto doc=p::open(webcc::blob::create(webcc::bytes_view(d,2)));
  auto c=webcc::canvas::create_canvas("",1,1);
  auto r=p::render_page(doc,0,c,1); p::cancel_render(r); p::close(doc);
  return (int)p::page_width(doc,0); }`,

  compression: `#include "webcc/compression.h"
#include "webcc/canvas.h"
int main(){ uint8_t d[3]={1,2,3};
  webcc::compression::compress(webcc::bytes_view(d,3),"deflate");
  webcc::compression::decompress(webcc::bytes_view(d,3),"gzip");
  auto c=webcc::canvas::create_canvas("",1,1); auto x=webcc::canvas::get_context_2d(c);
  auto px=webcc::canvas::get_image_data(x,0,0,1,1); return (int)px.size(); }`,

  fetch_storage: `#include "webcc/fetch.h"
#include "webcc/storage.h"
int main(){ webcc::fetch::get("/api","{}");
  webcc::storage::set_item("k","v"); webcc::storage::get_item("k");
  webcc::storage::remove_item("k"); webcc::storage::clear(); webcc::storage::persist(); }`,

  webgpu: `#include "webcc/wgpu.h"
int main(){ webcc::wgpu::request_adapter(); }`,

  // WEBCC_JS inline-JavaScript escape hatch: each named function becomes a wasm
  // import whose name carries its full source, mirrored back into app.js as a
  // handler. Numeric + const char* params, a quoted/multi-line body, and the
  // void/int/double return types must all produce syntactically valid JS.
  inline_js: `#include "webcc/system.h"
WEBCC_JS(void, log_msg, (const char* m), { console.log("inline:", m); });
WEBCC_JS(int, js_add, (int a, int b), { return a + b; });
WEBCC_JS(double, js_now, (), { return performance.now(); });
WEBCC_JS(void, add_para, (const char* text), {
  const p = document.createElement('p');
  p.textContent = text;
  document.body.appendChild(p);
});
int main(){
  log_msg("hello");
  int s = js_add(2, 3);
  double t = js_now();
  add_para("made in raw JS");
  (void)s; (void)t;
}`,
};

const work = mkdtempSync(join(tmpdir(), "webcc-js-"));
let failures = 0;

for (const [name, src] of Object.entries(cases)) {
  const srcPath = join(work, `${name}.cc`);
  const outDir = join(work, name);
  writeFileSync(srcPath, src);
  execFileSync("mkdir", ["-p", outDir]);

  // app.js is generated from the linked wasm's import table (linker-driven
  // feature detection), so a successful compile+link is now a prerequisite. We
  // run webcc fully, then syntax-check whatever app.js it produced.
  try {
    execFileSync(webccBin, ["-o", outDir, srcPath], {
      cwd: repoRoot,
      stdio: "pipe",
    });
  } catch (e) {
    // webcc exited non-zero (e.g. compile/link failure). app.js won't exist;
    // the readFileSync below reports it as a failure for this case.
  }

  let js;
  try {
    js = readFileSync(join(outDir, "app.js"), "utf8");
  } catch {
    console.error(`  FAIL  ${name}: app.js was not generated`);
    failures++;
    continue;
  }

  try {
    // Parse-only: constructing a Script compiles (syntax-checks) without running.
    new vm.Script(js, { filename: `${name}/app.js` });
    console.log(`  PASS  ${name} (app.js parses, ${js.length} bytes)`);
  } catch (e) {
    console.error(`  FAIL  ${name}: ${e.message}`);
    failures++;
  }
}

rmSync(work, { recursive: true, force: true });

// core/random.h run for real: the first number drawn comes from the page's seed import, so two
// loads differ; with no seed (0) a run repeats from the fixed start
{
  const dir = mkdtempSync(join(tmpdir(), "webcc-random-"));
  try {
    writeFileSync(join(dir, "r.cc"), `#include "webcc/core/random.h"
int main(){ return webcc::random_int(0, 1000000000); }`);
    execFileSync(webccBin, ["-o", join(dir, "out"), join(dir, "r.cc")], { cwd: repoRoot, stdio: "pipe" });
    const js = readFileSync(join(dir, "out", "app.js"), "utf8");
    if (!js.includes("webcc_system_get_random_seed") || !js.includes("crypto.getRandomValues"))
      throw new Error("app.js has no seed import that asks crypto.getRandomValues");
    const wasm = new WebAssembly.Module(readFileSync(join(dir, "out", "app.wasm")));
    const draw = (seed) => {
      const env = new Proxy({ webcc_system_get_random_seed: seed }, { get: (t, k) => t[k] ?? (() => 0) });
      const stubs = new Proxy({}, { get: (t, k) => new Proxy({}, { get: () => () => 0 }) });
      const imports = new Proxy({ env }, { get: (t, k) => t[k] ?? stubs[k] });
      return new WebAssembly.Instance(wasm, imports).exports.main();
    };
    const counter = (from) => { let n = from; return () => n++; };
    const a = draw(counter(1000)), b = draw(counter(2000)), again = draw(counter(1000));
    const none = draw(() => 0), none2 = draw(() => 0);
    if (a === b) throw new Error(`two seeds drew the same number ${a}`);
    if (a !== again) throw new Error(`one seed drew ${a} then ${again}`);
    if (none !== none2 || none === a) throw new Error(`no seed drew ${none} then ${none2}`);
    console.log("  PASS  random.h takes its seed from the page");
  } catch (e) {
    console.error(`  FAIL  random.h seed: ${e.message}`);
    failures++;
  }
  rmSync(dir, { recursive: true, force: true });
}

// the loader run for real: a wasm download that fails once is tried again, after 2 s online or
// at the 'online' event offline, and main runs; one that fails twice reaches the page as an error
{
  const dir = mkdtempSync(join(tmpdir(), "webcc-load-"));
  try {
    writeFileSync(join(dir, "l.cc"), `#include "webcc/system.h"
int main(){ webcc::system::log("started"); webcc::flush(); }`);
    execFileSync(webccBin, ["-o", join(dir, "out"), join(dir, "l.cc")], { cwd: repoRoot, stdio: "pipe" });
    const js = readFileSync(join(dir, "out", "app.js"), "utf8");
    const bytes = readFileSync(join(dir, "out", "app.wasm"));
    const load = (online, failures) => new Promise((resolve) => {
      const seen = { fetches: 0, waits: [], log: [], error: null, online: null };
      const done = () => resolve(seen);
      const page = {
        console: { log: (m) => { seen.log.push(String(m)); done(); }, warn() {}, error() {} },
        navigator: { userAgent: "node", onLine: online },
        location: { href: "http://x/" },
        document: { currentScript: null, addEventListener() {} },
        URL, TextDecoder, TextEncoder, WebAssembly, Response,
        fetch: async () => {
          if (++seen.fetches <= failures) throw new TypeError("Load failed");
          return new Response(bytes, { headers: { "Content-Type": "application/wasm" } });
        },
        // the retry's wait and the failure's rethrow both come through here
        setTimeout: (f, ms) => { seen.waits.push(ms ?? 0); try { f(); } catch (e) { seen.error = e; done(); } },
        addEventListener: (type, f) => { if (type === "online") seen.online = f; },
      };
      page.window = page;
      vm.runInNewContext(js, page);
      // offline: nothing more happens until the browser says it's back
      if (!online) setImmediate(() => {
        if (seen.fetches !== 1 || !seen.online) return done();
        page.navigator.onLine = true;
        seen.online();
      });
    });
    const cases = [
      ["online, first try fails", await load(true, 1), s => s.fetches === 2 && s.waits[0] === 2000 && s.log[0] === "started"],
      ["offline, first try fails", await load(false, 1), s => s.fetches === 2 && !s.waits.includes(2000) && s.log[0] === "started"],
      ["fails twice", await load(true, 2), s => s.fetches === 2 && !s.log.length && /Load failed/.test(String(s.error))],
      ["first try works", await load(true, 0), s => s.fetches === 1 && s.log[0] === "started"],
    ];
    for (const [name, seen, ok] of cases) {
      if (ok(seen)) console.log(`  PASS  loader: ${name}`);
      else { console.error(`  FAIL  loader: ${name}: ${JSON.stringify({ ...seen, online: !!seen.online, error: String(seen.error) })}`); failures++; }
    }
  } catch (e) {
    console.error(`  FAIL  loader: ${e.message}`);
    failures++;
  }
  rmSync(dir, { recursive: true, force: true });
}

// js/store.js run for real: a page with no usable localStorage (null in a WebView with storage
// off, a throw when site data is blocked) gets one in memory instead of a crash at the first read
{
  const store = readFileSync(join(repoRoot, "js/store.js"), "utf8");
  const blocked = {};
  Object.defineProperty(blocked, "localStorage", { get() { throw new Error("SecurityError"); } });
  const real = new Map();
  const pages = {
    null: { localStorage: null },
    throwing: blocked,
    working: { localStorage: { getItem: k => real.get(k) ?? null, setItem: (k, v) => real.set(k, v),
      removeItem: k => real.delete(k), clear: () => real.clear() } },
  };
  for (const [name, page] of Object.entries(pages)) {
    try {
      const s = vm.runInNewContext(store + "\n__wcc_store", page);
      s.setItem("k", "v");
      const got = s.getItem("k");
      s.removeItem("k");
      if (got !== "v" || s.getItem("k") !== null) throw new Error(`read back ${got}`);
      if (name === "working" && s !== page.localStorage)
        throw new Error("not the page's own localStorage");
      console.log(`  PASS  store.js with localStorage ${name}`);
    } catch (e) {
      console.error(`  FAIL  store.js with localStorage ${name}: ${e.message}`);
      failures++;
    }
  }
}

console.log("");
if (failures) {
  console.error(`${failures} JS validation failure(s).`);
  process.exit(1);
}
console.log("All generated app.js files are valid JavaScript.");
