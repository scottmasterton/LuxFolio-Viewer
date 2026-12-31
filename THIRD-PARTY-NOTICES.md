# Third-party software

LuxFolio Viewer includes these libraries, unmodified apart from two changes to PDF.js when it is built: it is turned from a module into an ordinary script, and two small functions in its worker (`fetchSync` and `IccColorSpace.setOptions`) are changed so that its colour-management files, built in, are found without downloading anything. All of them are built into `dist/LuxFolio Viewer.html` and into every shareable copy it saves.

## PDF.js 6.5.438 (legacy build)

Reads and draws the PDF. Copyright Mozilla Foundation. <https://github.com/mozilla/pdf.js>

Licensed under the Apache License 2.0. The full text is in `vendor/LICENSE-pdfjs.txt`.

## Picture decoders from PDF.js 6.5.438

`vendor/wasm/openjpeg.wasm` (JPEG 2000 pictures) is built from OpenJPEG, under the 2-clause BSD licence, and `vendor/wasm/jbig2.wasm` (JBIG2 pictures, common in scans) from PDFium's JBIG2 decoder, under a BSD-style licence, and `vendor/wasm/qcms_bg.wasm` (colour profiles, as in CMYK print PDFs) from qcms, under the MIT licence. `vendor/iccs/CGATS001Compat-v2-micro.icc`, the CMYK profile PDF.js uses for plain CMYK, is in the public domain (CC0); see `vendor/iccs/LICENSE`. Mozilla's own parts are under the Apache License 2.0 and the BSD licence. The full texts are in `vendor/wasm/`.

## StPageFlip (page-flip) 2.0.7

Turns the pages. <https://github.com/Nodlik/StPageFlip>

```
MIT License

Copyright (c) 2020 Nodlik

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

## Jost

The lettering on the website only, not in the viewer. Copyright 2020 The Jost Project Authors. <https://github.com/indestructible-type/Jost>

Licensed under the SIL Open Font License 1.1. The full text is in `src/web/site/jost-licence.txt`.
