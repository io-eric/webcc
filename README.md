<div align="center">
  <img src="docs/images/logo.png" alt="WebCC Logo" width="400">

# WebCC

[![CI](https://github.com/io-eric/webcc/actions/workflows/ci.yml/badge.svg)](https://github.com/io-eric/webcc/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](http://makeapullrequest.com)

**WebCC** is a lightweight, zero-dependency C++ toolchain and framework for building WebAssembly applications.  
It provides a direct, high-performance bridge between C++ and HTML5 APIs (DOM, Canvas, WebGL, WebGPU, Audio, ...).

</div>

<p align="center">
  <img src="docs/images/webcc_diagram.png" alt="WebCC Architecture Diagram" width=500">
</p>

## Features

- Generates minimal WASM binaries and glue code.
- No heavy runtimes or external libraries required.
- Uses a binary command buffer to batch API calls, minimizing C++/JS boundary overhead.
- Supports DOM, Canvas 2D, WebGL, WebGPU, Audio, Input, WebSockets, and more.
- **Lightweight STL Compat**: Includes a minimal compatibility layer for common STL headers (`vector`, `string`, `iostream`, etc.) designed to be a fraction of the size of standard implementations.
- A single CLI tool handles code generation and compilation.
- **Inline JS escape hatch** (`WEBCC_JS`): drop raw JavaScript inline for APIs the schema doesn't cover yet. Still tree-shaken via the import table, with zero cost when unused.
- Incremental compilation using `.webcc_cache` for faster rebuilds.
- Easily extensible API: generates headers and glue code based on a schema definition.

## Benchmarks

WebCC is designed to be lightweight. In a [Canvas 2D benchmark](benchmark/) rendering 10,000 rectangles:

- **Binary Size**: WebCC produces significantly smaller binaries (~3KB WASM) compared to Emscripten (~150KB WASM).
- **Performance**: WebCC achieves higher FPS by minimizing overhead at the C++/JS boundary.
- **Memory**: Lower JS and WASM heap usage.

<p align="center">
  <img src="benchmark/benchmark_results.svg" alt="Benchmark Results" width="600">
</p>

See the [benchmark/](benchmark/) directory for details and to run it yourself.

## Documentation

Full documentation is available in the [docs/](docs/index.md) directory.
- [**Getting Started Guide**](docs/getting_started.md): A step-by-step tutorial for your first project.
- [**API Reference**](docs/index.md#api-reference): Detailed documentation for all modules.
- [**Architecture**](docs/architecture.md): Deep dive into how WebCC works.

## Quick Start

### Example

Here is a complete example of creating a Canvas, handling mouse input, and running a loop:

```cpp
#include "webcc/canvas.h"
#include "webcc/dom.h"
#include "webcc/system.h"
#include "webcc/input.h"

// Global handles
webcc::Canvas canvas;
webcc::CanvasContext2D ctx;
int mouse_x = 400;
int mouse_y = 300;

// Main loop function called every frame
void update(float time_ms) {
    // Poll events
    webcc::Event e;
    while (webcc::poll_event(e)) {
        if (auto event = e.as<webcc::input::MouseMoveEvent>()) {
            mouse_x = event->x;
            mouse_y = event->y;
        }
    }

    // Clear background (Blue)
    webcc::canvas::set_fill_style(ctx, 52, 152, 219);
    webcc::canvas::fill_rect(ctx, 0, 0, 800, 600);

    // Draw circle at mouse position (Yellow)
    webcc::canvas::begin_path(ctx);
    webcc::canvas::arc(ctx, mouse_x, mouse_y, 50, 0, 6.28318f);
    webcc::canvas::set_fill_style(ctx, 241, 196, 15);
    webcc::canvas::fill(ctx);

    // Draw text
    webcc::canvas::set_font(ctx, "30px Arial");
    webcc::canvas::set_fill_style(ctx, 255, 255, 255);
    webcc::canvas::fill_text(ctx, "Move your mouse!", 280, 500);

    // Flush commands to JS
    webcc::flush();
}

int main() {
    // Setup DOM
    webcc::handle body = webcc::dom::get_body();
    canvas = webcc::canvas::create_canvas("game-canvas", 800, 600);
    webcc::dom::append_child(body, canvas);
    
    // Get Context
    ctx = webcc::canvas::get_context_2d(canvas);
    
    // Initialize mouse input on the canvas
    webcc::input::init_mouse(canvas);

    // Start the main loop
    webcc::system::set_main_loop(update);
    
    // Flush commands to JS
    webcc::flush();
    
    return 0;
}
```

### Inline JavaScript (escape hatch)

Need a browser API the schema doesn't cover yet? Define a function with a raw-JavaScript body using `WEBCC_JS`, then call it like any other C++ function. Its whole source is compiled into a wasm import name, so it's tree-shaken like everything else and costs nothing when unused.

```cpp
#include "webcc/system.h"   // any webcc header makes WEBCC_JS available

// WEBCC_JS(return_type, name, (params), { body }): params are passed by name
WEBCC_JS(void, set_title, (const char* title), {
    document.title = title;
});
WEBCC_JS(int, js_add, (int a, int b), {
    return a + b;
});

int main() {
    set_title("Hello from C++");
    int sum = js_add(2, 3);
    (void)sum;
    return 0;
}
```

Parameters cross by name: numeric types arrive as JS numbers and `const char*` is auto-decoded to a JS string. Calls run **synchronously** and `flush()` first (so they see preceding batched commands), which also means each one crosses the JS boundary; on hot paths prefer a real schema command, which batches. Data goes the other way as a message: a body calls `push_event_js_MESSAGE(channel, text)`, now or later from a promise or a listener, and the program reads it with `poll_event` as `webcc::js::MessageEvent`. See [docs/api/inline_js.md](docs/api/inline_js.md) for the full reference.

### Building & Running

1.  **Build the toolchain** (first time only):
    Bootstraps the `webcc` compiler. This script compiles a bootstrap version of the tool, generates the API headers from the schema, and then compiles the final `webcc` binary with the schema embedded.
    ```bash
    ./build.sh
    ```
    The script will also offer to install `webcc` to your system PATH.

2.  **Compile your app**:
    ```bash
    webcc main.cc
    ```
    (Use `./webcc` if you chose not to install it to your PATH).

3.  **Run**:
    ```bash
    python3 -m http.server
    ```
    Open [http://localhost:8000](http://localhost:8000).

## Installation

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/io-eric/webcc.git
    cd webcc
    ```

2.  **Prerequisites**:
    - Linux, macOS, or Windows (via WSL) with Bash.
    - `clang++` version 16 or later (required for full C++20 support).
      - Ubuntu/Debian: `sudo apt install clang-16`
      - macOS: `brew install llvm`
      - Fedora: `sudo dnf install clang`

## CLI Reference

The `webcc` tool is your primary interface for the framework.

### 1. Generate Headers
Generates the C++ header files in `include/webcc/` from `schema.def`.
> **Note**: This is used internally by `build.sh`. If you modify `schema.def`, you should run `./build.sh` to rebuild the tool so that the embedded schema matches your changes.
```bash
./webcc --headers [schema.def]
```

### 2. Compile Application
Compiles your C++ source files into `app.wasm`, and generates the optimized `app.js` and `index.html`.
Use the `--out <dir>` flag to specify the output directory (defaults to the current directory).
Use `--quiet` to print nothing but errors and warnings, `--progress` to print one `>> step` line per step for a tool that shows the current step, `--dev` for a build that is quick to make rather than small or fast (-O0, no link-time optimization; use another `--cache-dir` for it).
Use the `--cache-dir <dir>` flag to specify the cache directory (defaults to `.webcc_cache` in the source directory).
Use the `--template <path>` or `-t <path>` flag to specify a custom HTML template file.

Use `--render <path>=<out.html>` for a first render without a browser: the sources are compiled for the host machine with `src/core/host_render.cc` as the runtime, run once per `--render` with `system::get_pathname()` answering `<path>`, and the HTML of the page they build is written to the file (needs a host `clang++`). `--render out.html` renders `/`. Commands that don't build the page are skipped, imports with a result answer with zero, and the page gets the frames it asks for until one changes nothing. A title or description the page set (`system::set_title`, `system::set_description`) goes to `<out.html>.head`, a line `title<TAB>...` and a line `description<TAB>...`, each only when set; no file when it set neither.
`--run` builds for the host the same way and runs the program once instead: its output and exit code are passed through, `system::log`, `warn` and `error` print to its output as a browser's console would (a render keeps them quiet), and whatever page it built is printed when it ends. For a program that is checked by running it rather than by looking at it.

A program run on the host can read its page and act on it with `webcc/host.h`: `query` and `count` by CSS selector (tag, `#id`, `.class`, `[attr]`, `[attr=value]`, `:first-child`, `:last-child`, `:nth-child(n)`, `:not(...)`, descendant, `>` and `,`), `text` and `html` of an element, and `click`, `press` (pointer down, then up, as a mouse, pen or finger), `input`, `change` and `keydown`, which reach the element's and its ancestors' listeners as events read with `poll_event`, the same as in a browser. `clear` empties the body.
```bash
./webcc main.cc [other_sources.cc ...] [--out dist] [--cache-dir .cache] [--template index.template.html] [--quiet] [--progress]
```

### 3. Custom HTML Templates
WebCC supports custom HTML templates for your application. Create a file named `index.template.html` in your project directory or output directory:

```html
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>My App</title>
    <link rel="stylesheet" href="styles.css">
</head>
<body>
{{script}}
</body>
</html>
```

WebCC will automatically inject the `<script src="app.js"></script>` tag where you place the `{{script}}` placeholder. If no placeholder is found, the script tag is inserted before `</body>`.

Template search order (first match wins):
1. `index.template.html` in the current working directory
2. `index.template.html` in the output directory

## Examples

**[View Live Demos](https://io-eric.github.io/webcc/)**

Check the `examples/` directory for complete demos.

### 1. Canvas 2D (`webcc_canvas`)
Interactive 2D graphics with mouse tracking.

<img src="docs/images/canvas_demo.gif" width="400" alt="Canvas Demo">

### 2. WebGL 3D (`webcc_webgl`)
A rotating 3D cube using raw WebGL calls.

<img src="docs/images/webgl_demo.gif" width="400" alt="WebGL Demo">

### 3. WebGL Waves (`webcc_webgl_waves`)
Animated wave terrain using WebGL shaders.

<img src="docs/images/webgl_waves_demo.gif" width="400" alt="WebGL Waves Demo">

### 4. WebGPU (`webcc_webgpu`)
A triangle rendered using the WebGPU API.

### 5. DOM Manipulation (`webcc_dom`)
Creating and styling HTML elements from C++.

<img src="docs/images/dom_demo.gif" width="400" alt="DOM Demo">

## Contributing ✅

- **Contributions welcome.** If you'd like to add a command, update `schema.def` following the file format and run `./build.sh` to regenerate the toolchain.
- **Small PRs are best.** Include a short example (or a unit test) demonstrating the new API and a brief description in the PR.
- **Tips:** Prefer returning integer handles for created resources (use `RET:int32`), register DOM/audio/image objects in the `elements` map when appropriate, and ensure your JS implementation is robust (checks for missing handles, etc.).
****

## FAQ

### The schema doesn't cover the API I need. Can I just write JS?

Yes, but prefer the schema. Declaring a command in [`schema.def`](schema.def) gives you a typed, batched, reusable C++ function, always the better option on hot paths. For the gaps, `WEBCC_JS` is the escape hatch: a C++ function with a raw-JavaScript body (like Emscripten's `EM_JS`, but built the WebCC way so it's tree-shaken and dispatched through the ordinary wasm import table, no runtime machinery). See [Inline JavaScript](docs/api/inline_js.md) for the full reference.

The long game is still to grow the schema until you rarely reach for this.

### Should I switch from Emscripten to WebCC?

Depends on the project, honestly.

- **Starting from scratch?** Go for it.
- **Big existing Emscripten codebase?** Probably not yet. WebCC's STL compat layer is still limited and not every browser API is covered in the schema, so you'd hit gaps and end up filling them in yourself.

It's growing over time, so the gap keeps shrinking. But for now: the smaller and fresher the project, the better the fit.

## Modules

- **`webcc/dom.h`**: DOM manipulation (create, append, remove, attributes).
- **`webcc/canvas.h`**: HTML5 Canvas 2D context.
- **`webcc/webgl.h`**: WebGL context.
- **`webcc/wgpu.h`**: WebGPU context.
- **`webcc/audio.h`**: Audio playback and control.
- **`webcc/sound.h`**: Short sounds through Web Audio, decoded once and played without delay.
- **`webcc/input.h`**: Mouse and keyboard input.
- **`webcc/system.h`**: System utilities.
- **`webcc/websocket.h`**: WebSocket communication.
- **`webcc/pdf.h`**: Render PDF pages into a canvas (with pdf.js), write PDFs.
- **`webcc/files.h`**: Open files with the file dialog, save files as downloads.
- **`webcc/clipboard.h`**: Copy text, receive pasted text and images.
- **`webcc/storage.h`**: Local storage.
- **`webcc/idb.h`**: Binary key-value storage on IndexedDB.
- **`webcc/image.h`**: Image loading.

## License

[MIT](LICENSE)
