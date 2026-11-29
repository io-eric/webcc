# Sound API

`webcc::sound` plays short sounds through Web Audio. A file is fetched and decoded once, then played
from memory; plays can overlap and don't stall. For streaming or long files use `webcc::audio`.

## Header

```cpp
#include "webcc/sound.h"
```

## Functions

```cpp
webcc::Sound load(webcc::string_view src);          // LOADED or ERROR event
void play(webcc::Sound s, double volume = 1, double rate = 1);
void set_master_volume(double volume);
uint8_t is_loaded(webcc::Sound s);
void free(webcc::Sound s);
```

`rate` 1 is the original pitch, 2 an octave up. The context resumes on the page's first touch, since
mobile browsers only start audio from a gesture.
