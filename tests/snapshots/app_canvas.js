
const supportsStreaming = () => {
    try {
        if (typeof WebAssembly === 'undefined') return false;
        if (typeof WebAssembly.instantiateStreaming !== 'function') return false;
        
        return !/^((?!chrome|android).)*safari/i.test(navigator.userAgent) ||
               parseInt(navigator.userAgent.match(/version\/(\d+)/i)?.[1] || 0) >= 15;
    } catch { return false; }
};

const run = async () => {
    const scriptSrc = document.currentScript && document.currentScript.src;
    const assetBase = new URL('.', scriptSrc || window.location.href);
    const wasmUrl = new URL('app.wasm', assetBase);

    const _wm = () => {}; // shared no-op for void-command feature markers (never called)
    const imports = {
        env: {
            // C++ calls this function to tell JS "I wrote commands, please execute them"
            webcc_js_flush: (ptr, size) => flush(ptr, size),
            // C++ runtime
            __cxa_atexit: () => 0,
            __cxa_thread_atexit: () => 0,
            __cxa_finalize: () => {}
,
            webcc_canvas_create_canvas: (dom_id_ptr, dom_id_len, width, height) => {
                const dom_id = decoder.decode(new Uint8Array(memory.buffer, dom_id_ptr, dom_id_len));
                const handle = (window.webcc_next_id = (window.webcc_next_id || 0) + 1); const c = document.createElement('canvas'); c.id = dom_id; c.width = width; c.height = height; elements[dom_id] = c; elements[handle] = c; return handle;
            }
,
            webcc_canvas_get_context_2d: (canvas_handle, flags) => {
                const handle = (window.webcc_next_id = (window.webcc_next_id || 0) + 1); const c = elements[canvas_handle]; if(!c) { console.warn('get_context_2d: unknown canvas', canvas_handle); return -1; } contexts[handle] = c.getContext('2d', { desynchronized: !!(flags & 1), alpha: !(flags & 2) }); return handle;
            }

        },
        w: new Proxy({}, { get: () => _wm })
    };

    // a dropped download (a weak connection, or offline on a first visit) gets one more try once
    // the browser is back online, or after 2 s when it thinks it still is; anything after the
    // fetch itself (a bad response, a compile error) isn't retried
    let response;
    try {
        response = await fetch(wasmUrl);
    } catch (e) {
        await new Promise(r => navigator.onLine === false ? addEventListener('online', r, { once: true }) : setTimeout(r, 2000));
        response = await fetch(wasmUrl);
    }
    let mod;
    if (supportsStreaming()) {
        mod = await WebAssembly.instantiateStreaming(response, imports);
    } else {
        const bytes = await response.arrayBuffer();
        mod = await WebAssembly.instantiate(bytes, imports);
    }
    const { memory, main, __indirect_function_table: table, webcc_event_buffer_ptr, webcc_event_offset_ptr, webcc_event_buffer_capacity, webcc_scratch_buffer_ptr } = mod.instance.exports;

    const event_buffer_ptr_val = webcc_event_buffer_ptr();
    const event_offset_ptr_val = webcc_event_offset_ptr();
    const scratch_buffer_ptr_val = webcc_scratch_buffer_ptr();
    let event_offset_view = new Uint32Array(memory.buffer, event_offset_ptr_val, 1);
    let event_u8 = new Uint8Array(memory.buffer, event_buffer_ptr_val);
    let event_i32 = new Int32Array(memory.buffer, event_buffer_ptr_val);
    let event_f32 = new Float32Array(memory.buffer, event_buffer_ptr_val);
    let event_f64 = new Float64Array(memory.buffer, event_buffer_ptr_val);
    // svg tags need their namespace, and keep attribute case there
    const _svgTags = new Set(['svg','path','circle','ellipse','rect','line','polyline','polygon','g','defs','use','image','text','tspan','linearGradient','radialGradient','stop','clipPath','mask','pattern','symbol','marker','foreignObject','filter','feGaussianBlur','feOffset','feBlend','feColorMatrix']);
    const _mkel = (tag) => _svgTags.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    function _eventViews() {
        if (event_u8.buffer === memory.buffer) return;
        event_u8 = new Uint8Array(memory.buffer, event_buffer_ptr_val);
        event_i32 = new Int32Array(memory.buffer, event_buffer_ptr_val);
        event_f32 = new Float32Array(memory.buffer, event_buffer_ptr_val);
        event_f64 = new Float64Array(memory.buffer, event_buffer_ptr_val);
        event_offset_view = new Uint32Array(memory.buffer, event_offset_ptr_val, 1);
    }
    const text_encoder = new TextEncoder();
    const EVENT_BUFFER_SIZE = webcc_event_buffer_capacity();

    let _updateFn = null;
    let _updatePending = false;
    let _inUpdate = false;
    // on demand: no rAF loop
    let _frameOnDemand = false;
    let _frameRaf = 0;
    let _wakeTimer = 0;
    // true while the update comes from an animation frame, false for one an input asked for
    let _inFrame = false;
    function _update(t) {
        if (!_updateFn || _inUpdate) return false;
        if (_frameRaf) { cancelAnimationFrame(_frameRaf); _frameRaf = 0; }
        if (_wakeTimer) { clearTimeout(_wakeTimer); _wakeTimer = 0; }
        _inUpdate = true;
        try { _updateFn(t); } finally { _inUpdate = false; }
        return true;
    }
    function _frame(t) {
        _inFrame = true;
        try { return _update(t); } finally { _inFrame = false; }
    }
    function _requestFrame() {
        if (_frameRaf || (_updateFn && !_frameOnDemand)) return;
        _frameRaf = requestAnimationFrame((t) => { _frameRaf = 0; if (_frameOnDemand) _frame(t); });
    }
    // rAF doesn't run in a hidden tab, events still have to
    function _wake() {
        if (!document.hidden) return _requestFrame();
        if (!_wakeTimer) _wakeTimer = setTimeout(() => { _wakeTimer = 0; _update(performance.now()); });
    }
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) return;
        _eventViews();
        if (event_offset_view[0]) _wake();
    });
    function _triggerDiscreteUpdate() {
        if (_updateFn && !_updatePending) {
            _updatePending = true;
            queueMicrotask(() => { _updatePending = false; _update(performance.now()); });
        }
    }

    const elements = []; elements[0] = document.body;
    const contexts = [];

    // Reusable text decoder to avoid garbage collection overhead
    const decoder = new TextDecoder();
    // most strings in a command are a tag, an attribute or a short text: for those a decode call
    // costs more than the string, so short ASCII runs are built directly
    const _str = (pos, len) => {
        if (len > 64) return decoder.decode(u8.subarray(pos, pos + len));
        for (let i = pos, e = pos + len; i < e; i++) if (u8[i] > 127) return decoder.decode(u8.subarray(pos, pos + len));
        return String.fromCharCode.apply(null, u8.subarray(pos, pos + len));
    };
    let u8 = new Uint8Array(memory.buffer);
    let i32 = new Int32Array(memory.buffer);
    let f32 = new Float32Array(memory.buffer);
    let f64 = new Float64Array(memory.buffer);

    function flush(ptr, size) {
        if (size === 0) return;

        if (u8.buffer !== memory.buffer) {
            u8 = new Uint8Array(memory.buffer);
            i32 = new Int32Array(memory.buffer);
            f32 = new Float32Array(memory.buffer);
            f64 = new Float64Array(memory.buffer);
        }

        let pos = ptr;
        const end = ptr + size;

        // Loop through the buffer
        while (pos < end) {
            if (pos + 4 > end) {
                console.error("WebCC: Unexpected end of buffer reading opcode");
                break;
            }
            const opcode = i32[pos >> 2];
            pos += 4;

            switch (opcode) {
                case 83: {
                    if (pos + 4 > end) { console.error('WebCC: OOB handle'); break; }
                    const handle = i32[pos >> 2]; pos += 4;
                    if (pos % 8 !== 0) pos += (8 - (pos % 8));
                    if (pos + 8 > end) { console.error('WebCC: OOB x'); break; }
                    const x = f64[pos >> 3]; pos += 8;
                    if (pos % 8 !== 0) pos += (8 - (pos % 8));
                    if (pos + 8 > end) { console.error('WebCC: OOB y'); break; }
                    const y = f64[pos >> 3]; pos += 8;
                    if (pos % 8 !== 0) pos += (8 - (pos % 8));
                    if (pos + 8 > end) { console.error('WebCC: OOB w'); break; }
                    const w = f64[pos >> 3]; pos += 8;
                    if (pos % 8 !== 0) pos += (8 - (pos % 8));
                    if (pos + 8 > end) { console.error('WebCC: OOB h'); break; }
                    const h = f64[pos >> 3]; pos += 8;
                    { const ctx = contexts[handle]; if(!ctx){ console.warn('fill_rect: unknown context', handle); continue; } ctx.fillRect(x, y, w, h); }
                    break;
                }

                default:
                    console.error("Unknown opcode:", opcode);
                    return;
            }
        }
    }

    // Run the C++ main function
    if (main) main();
};
// a failure while starting (the fetch, or main itself) is rethrown as an ordinary uncaught
// error, so it shows in the console and reaches window 'error' listeners
run().catch(e => setTimeout(() => { throw e; }));
