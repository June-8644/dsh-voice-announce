# Third-party notices

## node-edge-tts (MIT)

`lib/drm.js` implements the Microsoft Edge `Sec-MS-GEC` v2 token
(`CS64-SHA256`). Its arithmetic follows the JavaScript implementation shipped by
`node-edge-tts` 1.2.12 (https://github.com/SchneeHertz/node-edge-tts), which is
distributed under the MIT License:

```
MIT License

Copyright (c) 2022 SchneeHertz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## edge-tts (reference only)

The token scheme and websocket protocol are documented by the reference
implementation `rany2/edge-tts` (https://github.com/rany2/edge-tts, GPL-3.0).
No code from that project is included in this package; the DRM arithmetic here
comes from the MIT-licensed JavaScript port named above.

## Microsoft speech service

`dsh-voice-announce` talks to Microsoft's online text-to-speech endpoint
(`api.msedgeservices.com`) using the same browser protocol Microsoft Edge's
"Read aloud" feature uses. The spoken text is sent to Microsoft for synthesis.
No Microsoft code is bundled, and no Microsoft API key is required.
