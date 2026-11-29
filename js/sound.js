// shared AudioContext, created on first use; resumed on touch since mobile needs a gesture
function __wcc_sound() {
    if (window.__wcc_sound_ctx) return window.__wcc_sound_ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    ctx.__wcc_master = master;
    const wake = () => { if (ctx.state !== 'running') ctx.resume(); };
    ['pointerdown', 'touchend', 'keydown'].forEach((e) => addEventListener(e, wake, { capture: true, passive: true }));
    window.__wcc_sound_ctx = ctx;
    return ctx;
}
